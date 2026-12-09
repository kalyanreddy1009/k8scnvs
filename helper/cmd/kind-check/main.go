// SPDX-License-Identifier: AGPL-3.0-only
// Test-only real kind cluster checker. It is not part of the application API.
package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	appsv1 "k8s.io/api/apps/v1"
	corev1 "k8s.io/api/core/v1"
	discoveryv1 "k8s.io/api/discovery/v1"
	rbacv1 "k8s.io/api/rbac/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/types"
	"k8s.io/apimachinery/pkg/util/intstr"
	"k8s.io/apimachinery/pkg/util/wait"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/tools/clientcmd"
	clientcmdapi "k8s.io/client-go/tools/clientcmd/api"
	"k8scnvs.local/helper/internal/cluster"
	"k8scnvs.local/helper/internal/isolate"
)

const (
	kindClusterName   = "k8scnvs-m6"
	adminContext      = "kind-k8scnvs-m6"
	restrictedContext = "kind-check-restricted"
	configMapGVR      = "v1/configmaps"
	canaryName        = "canary"
	canaryValue       = "KIND-CHECK-SECRET-CANARY-7f94c2"
)

type workload struct {
	deployment *appsv1.Deployment
	replicaSet *appsv1.ReplicaSet
	pod        *corev1.Pod
	service    *corev1.Service
	slice      *discoveryv1.EndpointSlice
	configMap  *corev1.ConfigMap
}

func main() {
	if err := run(); err != nil {
		fmt.Fprintf(os.Stderr, "FAIL kind-check: %s\n", err)
		os.Exit(1)
	}
}

func run() (runErr error) {
	var admin kubernetes.Interface
	var namespace, discoveryName, tokenName, temporaryDirectory string
	defer func() {
		cleanupErr := cleanupTestResources(admin, namespace, discoveryName, tokenName, temporaryDirectory)
		kindErr := cleanupKindCluster()
		if cleanupErr != nil || kindErr != nil {
			runErr = errors.Join(runErr, cleanupErr, kindErr)
			return
		}
		namespaceCount, temporaryCount := 0, 0
		if namespace != "" {
			namespaceCount = 1
		}
		if temporaryDirectory != "" {
			temporaryCount = 1
		}
		fmt.Printf("PASS cleanup namespaces=%d temp-files=%d kind-clusters=0\n", namespaceCount, temporaryCount)
	}()

	ctx, cancel := context.WithTimeout(context.Background(), 7*time.Minute)
	defer cancel()

	loadingRules := clientcmd.NewDefaultClientConfigLoadingRules()
	overrides := &clientcmd.ConfigOverrides{CurrentContext: adminContext}
	adminConfig, err := clientcmd.NewNonInteractiveDeferredLoadingClientConfig(loadingRules, overrides).ClientConfig()
	if err != nil {
		return errors.New("admin-context: standard current-user kubeconfig could not be loaded")
	}
	admin, err = kubernetes.NewForConfig(adminConfig)
	if err != nil {
		return errors.New("admin-context: admin client could not be initialized")
	}
	version, err := admin.Discovery().ServerVersion()
	if err != nil || version.GitVersion != "v1.37.0" {
		return errors.New("admin-context: expected real server version v1.37.0")
	}
	fmt.Printf("PASS admin-context version=%s\n", version.GitVersion)

	createdNamespace, err := admin.CoreV1().Namespaces().Create(ctx, &corev1.Namespace{
		ObjectMeta: metav1.ObjectMeta{GenerateName: "k8scnvs-m6-check-"},
	}, metav1.CreateOptions{})
	if err != nil {
		return errors.New("fixture: isolated namespace creation failed")
	}
	namespace = createdNamespace.Name
	discoveryName = namespace + "-discovery"
	tokenName = "reader-token"
	if err := createRBAC(ctx, admin, namespace, discoveryName); err != nil {
		return err
	}
	if err := createWorkloadObjects(ctx, admin, namespace); err != nil {
		return err
	}

	tokenSecret, err := admin.CoreV1().Secrets(namespace).Create(ctx, &corev1.Secret{
		ObjectMeta: metav1.ObjectMeta{
			Name:        tokenName,
			Annotations: map[string]string{corev1.ServiceAccountNameKey: "reader"},
		},
		Type: corev1.SecretTypeServiceAccountToken,
	}, metav1.CreateOptions{})
	if err != nil {
		return errors.New("restricted-kubeconfig: service-account token Secret creation failed")
	}
	if err := waitForToken(ctx, admin, namespace, tokenSecret.Name); err != nil {
		return err
	}
	temporaryDirectory, err = os.MkdirTemp("", "k8scnvs-m6-kind-check-")
	if err != nil {
		return errors.New("restricted-kubeconfig: private temporary directory creation failed")
	}
	restrictedPath := filepath.Join(temporaryDirectory, "restricted.yaml")
	if err := writeRestrictedKubeconfig(ctx, adminConfig.Host, adminConfig.TLSClientConfig.ServerName, admin, namespace, tokenSecret.Name, restrictedPath); err != nil {
		return err
	}
	// Read back only the private test identity; its contents are never logged.
	restrictedBytes, err := os.ReadFile(restrictedPath)
	if err != nil {
		return errors.New("restricted-kubeconfig: private kubeconfig could not be read")
	}
	restrictedConfig, err := clientcmd.RESTConfigFromKubeConfig(restrictedBytes)
	if err != nil {
		return errors.New("restricted-kubeconfig: private kubeconfig is invalid")
	}
	restricted, err := kubernetes.NewForConfig(restrictedConfig)
	if err != nil {
		return errors.New("restricted-kubeconfig: restricted client could not be initialized")
	}
	if err := verifyRBACDenials(ctx, restricted, namespace); err != nil {
		return err
	}
	fmt.Println("PASS restricted-rbac denials=5")

	ready, err := waitForWorkload(ctx, admin, namespace)
	if err != nil {
		return err
	}
	fmt.Println("PASS workload-ready pods=1")

	snapshot, clusterErr := cluster.Collect(ctx, string(restrictedBytes), restrictedContext, namespace)
	if clusterErr != nil {
		return fmt.Errorf("collect: helper failed (%s)", clusterErr.Code)
	}
	if err := verifySnapshot(snapshot, ready, namespace); err != nil {
		return err
	}
	fmt.Printf("PASS collect resources=%d version=%s\n", len(snapshot.Resources), snapshot.Provenance.ServerVersion)

	if err := verifyWatchLifecycle(ctx, admin, namespace, string(restrictedBytes), snapshot.Provenance.ResourceVersions[configMapGVR]); err != nil {
		return err
	}
	return nil
}

func createRBAC(ctx context.Context, admin kubernetes.Interface, namespace, discoveryName string) error {
	if _, err := admin.CoreV1().ServiceAccounts(namespace).Create(ctx, &corev1.ServiceAccount{
		ObjectMeta: metav1.ObjectMeta{Name: "reader"},
	}, metav1.CreateOptions{}); err != nil {
		return errors.New("rbac: ServiceAccount creation failed")
	}
	role := &rbacv1.Role{
		ObjectMeta: metav1.ObjectMeta{Name: "reader"},
		Rules: []rbacv1.PolicyRule{
			{APIGroups: []string{""}, Resources: []string{"pods", "services", "configmaps"}, Verbs: []string{"get", "list", "watch"}},
			{APIGroups: []string{"apps"}, Resources: []string{"deployments", "replicasets"}, Verbs: []string{"get", "list", "watch"}},
			{APIGroups: []string{"discovery.k8s.io"}, Resources: []string{"endpointslices"}, Verbs: []string{"get", "list", "watch"}},
		},
	}
	if _, err := admin.RbacV1().Roles(namespace).Create(ctx, role, metav1.CreateOptions{}); err != nil {
		return errors.New("rbac: Role creation failed")
	}
	binding := &rbacv1.RoleBinding{
		ObjectMeta: metav1.ObjectMeta{Name: "reader"},
		Subjects:   []rbacv1.Subject{{Kind: rbacv1.ServiceAccountKind, Name: "reader", Namespace: namespace}},
		RoleRef:    rbacv1.RoleRef{Kind: "Role", Name: "reader", APIGroup: rbacv1.GroupName},
	}
	if _, err := admin.RbacV1().RoleBindings(namespace).Create(ctx, binding, metav1.CreateOptions{}); err != nil {
		return errors.New("rbac: RoleBinding creation failed")
	}
	discoveryRole := &rbacv1.ClusterRole{
		ObjectMeta: metav1.ObjectMeta{Name: discoveryName},
		Rules: []rbacv1.PolicyRule{{
			NonResourceURLs: []string{"/api", "/api/*", "/apis", "/apis/*", "/version"},
			Verbs:           []string{"get"},
		}},
	}
	if _, err := admin.RbacV1().ClusterRoles().Create(ctx, discoveryRole, metav1.CreateOptions{}); err != nil {
		return errors.New("rbac: discovery ClusterRole creation failed")
	}
	discoveryBinding := &rbacv1.ClusterRoleBinding{
		ObjectMeta: metav1.ObjectMeta{Name: discoveryName},
		Subjects:   []rbacv1.Subject{{Kind: rbacv1.ServiceAccountKind, Name: "reader", Namespace: namespace}},
		RoleRef:    rbacv1.RoleRef{Kind: "ClusterRole", Name: discoveryName, APIGroup: rbacv1.GroupName},
	}
	if _, err := admin.RbacV1().ClusterRoleBindings().Create(ctx, discoveryBinding, metav1.CreateOptions{}); err != nil {
		return errors.New("rbac: discovery ClusterRoleBinding creation failed")
	}
	return nil
}

func createWorkloadObjects(ctx context.Context, admin kubernetes.Interface, namespace string) error {
	replicas := int32(1)
	labels := map[string]string{"app": "web"}
	deployment := &appsv1.Deployment{
		ObjectMeta: metav1.ObjectMeta{Name: "web"},
		Spec: appsv1.DeploymentSpec{
			Replicas: &replicas,
			Selector: &metav1.LabelSelector{MatchLabels: labels},
			Template: corev1.PodTemplateSpec{
				ObjectMeta: metav1.ObjectMeta{Labels: labels},
				Spec: corev1.PodSpec{Containers: []corev1.Container{{
					Name: "nginx", Image: "nginx:1.27", Ports: []corev1.ContainerPort{{ContainerPort: 80}},
				}}},
			},
		},
	}
	if _, err := admin.AppsV1().Deployments(namespace).Create(ctx, deployment, metav1.CreateOptions{}); err != nil {
		return errors.New("fixture: Deployment creation failed")
	}
	service := &corev1.Service{
		ObjectMeta: metav1.ObjectMeta{Name: "web"},
		Spec: corev1.ServiceSpec{
			Selector: labels,
			Ports:    []corev1.ServicePort{{Port: 80, TargetPort: intstr.FromInt32(80)}},
		},
	}
	if _, err := admin.CoreV1().Services(namespace).Create(ctx, service, metav1.CreateOptions{}); err != nil {
		return errors.New("fixture: Service creation failed")
	}
	if _, err := admin.CoreV1().ConfigMaps(namespace).Create(ctx, &corev1.ConfigMap{
		ObjectMeta: metav1.ObjectMeta{Name: "watch-target"},
		Data:       map[string]string{"phase": "snapshot"},
	}, metav1.CreateOptions{}); err != nil {
		return errors.New("fixture: ConfigMap creation failed")
	}
	if _, err := admin.CoreV1().Secrets(namespace).Create(ctx, &corev1.Secret{
		ObjectMeta: metav1.ObjectMeta{Name: canaryName},
		Data:       map[string][]byte{"credential": []byte(canaryValue)},
	}, metav1.CreateOptions{}); err != nil {
		return errors.New("fixture: Secret canary creation failed")
	}
	return nil
}

func waitForToken(ctx context.Context, admin kubernetes.Interface, namespace, name string) error {
	err := wait.PollUntilContextTimeout(ctx, 250*time.Millisecond, 20*time.Second, true, func(ctx context.Context) (bool, error) {
		secret, err := admin.CoreV1().Secrets(namespace).Get(ctx, name, metav1.GetOptions{})
		return err == nil && len(secret.Data[corev1.ServiceAccountTokenKey]) > 0 && len(secret.Data[corev1.ServiceAccountRootCAKey]) > 0, nil
	})
	if err != nil {
		return errors.New("restricted-kubeconfig: service-account token was not populated")
	}
	return nil
}

func writeRestrictedKubeconfig(ctx context.Context, server, serverName string, admin kubernetes.Interface, namespace, tokenName, path string) error {
	secret, err := admin.CoreV1().Secrets(namespace).Get(ctx, tokenName, metav1.GetOptions{})
	if err != nil {
		return errors.New("restricted-kubeconfig: populated token Secret could not be read")
	}
	token := secret.Data[corev1.ServiceAccountTokenKey]
	ca := secret.Data[corev1.ServiceAccountRootCAKey]
	if len(token) == 0 || len(ca) == 0 || server == "" {
		return errors.New("restricted-kubeconfig: token or cluster transport data is missing")
	}
	config := clientcmdapi.Config{
		CurrentContext: restrictedContext,
		Clusters: map[string]*clientcmdapi.Cluster{"kind": {
			Server: server, TLSServerName: serverName, CertificateAuthorityData: append([]byte(nil), ca...),
		}},
		AuthInfos: map[string]*clientcmdapi.AuthInfo{"reader": {Token: string(token)}},
		Contexts: map[string]*clientcmdapi.Context{restrictedContext: {
			Cluster: "kind", AuthInfo: "reader", Namespace: namespace,
		}},
	}
	raw, err := clientcmd.Write(config)
	if err != nil {
		return errors.New("restricted-kubeconfig: private kubeconfig encoding failed")
	}
	if err := isolate.WritePrivateFileAtomic(path, raw); err != nil {
		return errors.New("restricted-kubeconfig: private atomic write failed")
	}
	return nil
}

func verifyRBACDenials(ctx context.Context, restricted kubernetes.Interface, namespace string) error {
	if _, err := restricted.CoreV1().Secrets(namespace).Get(ctx, canaryName, metav1.GetOptions{}); !apierrors.IsForbidden(err) {
		return errors.New("restricted-rbac: Secret Get was not Forbidden")
	}
	if _, err := restricted.CoreV1().Secrets(namespace).List(ctx, metav1.ListOptions{}); !apierrors.IsForbidden(err) {
		return errors.New("restricted-rbac: Secret List was not Forbidden")
	}
	timeout := int64(5)
	secretWatch, err := restricted.CoreV1().Secrets(namespace).Watch(ctx, metav1.ListOptions{TimeoutSeconds: &timeout})
	if err == nil {
		secretWatch.Stop()
		return errors.New("restricted-rbac: Secret Watch was not Forbidden")
	}
	if !apierrors.IsForbidden(err) {
		return errors.New("restricted-rbac: Secret Watch did not return Forbidden")
	}
	if _, err := restricted.CoreV1().Secrets(namespace).Create(ctx, &corev1.Secret{
		ObjectMeta: metav1.ObjectMeta{Name: "create-probe"},
	}, metav1.CreateOptions{}); !apierrors.IsForbidden(err) {
		return errors.New("restricted-rbac: Secret Create was not Forbidden")
	}
	if _, err := restricted.CoreV1().ConfigMaps(namespace).Create(ctx, &corev1.ConfigMap{
		ObjectMeta: metav1.ObjectMeta{Name: "create-probe"},
	}, metav1.CreateOptions{}); !apierrors.IsForbidden(err) {
		return errors.New("restricted-rbac: ConfigMap Create was not Forbidden")
	}
	return nil
}

func waitForWorkload(ctx context.Context, admin kubernetes.Interface, namespace string) (*workload, error) {
	var ready *workload
	err := wait.PollUntilContextTimeout(ctx, time.Second, 4*time.Minute, true, func(ctx context.Context) (bool, error) {
		deployment, err := admin.AppsV1().Deployments(namespace).Get(ctx, "web", metav1.GetOptions{})
		if err != nil {
			return false, nil
		}
		replicaSets, err := admin.AppsV1().ReplicaSets(namespace).List(ctx, metav1.ListOptions{LabelSelector: "app=web"})
		if err != nil || len(replicaSets.Items) != 1 {
			return false, nil
		}
		pods, err := admin.CoreV1().Pods(namespace).List(ctx, metav1.ListOptions{LabelSelector: "app=web"})
		if err != nil || len(pods.Items) != 1 {
			return false, nil
		}
		service, err := admin.CoreV1().Services(namespace).Get(ctx, "web", metav1.GetOptions{})
		if err != nil {
			return false, nil
		}
		configMap, err := admin.CoreV1().ConfigMaps(namespace).Get(ctx, "watch-target", metav1.GetOptions{})
		if err != nil {
			return false, nil
		}
		slices, err := admin.DiscoveryV1().EndpointSlices(namespace).List(ctx, metav1.ListOptions{LabelSelector: discoveryv1.LabelServiceName + "=web"})
		if err != nil || len(slices.Items) != 1 {
			return false, nil
		}
		replicaSet := &replicaSets.Items[0]
		pod := &pods.Items[0]
		slice := &slices.Items[0]
		if !controlledBy(replicaSet, deployment.UID) || !controlledBy(pod, replicaSet.UID) || !controlledBy(slice, service.UID) {
			return false, nil
		}
		if deployment.Status.ObservedGeneration != deployment.Generation || deployment.Status.UpdatedReplicas != 1 ||
			deployment.Status.ReadyReplicas != 1 || deployment.Status.AvailableReplicas != 1 || deployment.Status.UnavailableReplicas != 0 ||
			replicaSet.Status.ObservedGeneration != replicaSet.Generation || replicaSet.Status.ReadyReplicas != 1 || replicaSet.Status.AvailableReplicas != 1 ||
			pod.Status.Phase != corev1.PodRunning || pod.Status.PodIP == "" || !podReady(pod) || len(pod.Spec.Containers) != 1 || pod.Spec.Containers[0].Image != "nginx:1.27" {
			return false, nil
		}
		if !sliceTargetsReadyPod(slice, pod) {
			return false, nil
		}
		ready = &workload{
			deployment: deployment.DeepCopy(), replicaSet: replicaSet.DeepCopy(), pod: pod.DeepCopy(),
			service: service.DeepCopy(), slice: slice.DeepCopy(), configMap: configMap.DeepCopy(),
		}
		return true, nil
	})
	if err != nil {
		return nil, errors.New("workload-ready: real Pod, controller owner chain, or EndpointSlice did not become ready")
	}
	return ready, nil
}

func controlledBy(object metav1.Object, uid types.UID) bool {
	controller := metav1.GetControllerOf(object)
	return controller != nil && controller.UID == uid
}

func podReady(pod *corev1.Pod) bool {
	for _, condition := range pod.Status.Conditions {
		if condition.Type == corev1.PodReady && condition.Status == corev1.ConditionTrue {
			return true
		}
	}
	return false
}

func sliceTargetsReadyPod(slice *discoveryv1.EndpointSlice, pod *corev1.Pod) bool {
	for _, endpoint := range slice.Endpoints {
		target := endpoint.TargetRef
		if target == nil || target.UID != pod.UID || target.Kind != "Pod" || target.Name != pod.Name || target.Namespace != pod.Namespace ||
			endpoint.Conditions.Ready == nil || !*endpoint.Conditions.Ready {
			continue
		}
		for _, address := range endpoint.Addresses {
			if address == pod.Status.PodIP {
				return true
			}
		}
	}
	return false
}

func verifySnapshot(snapshot *cluster.Result, ready *workload, namespace string) error {
	if snapshot == nil || snapshot.Provenance.Context != restrictedContext || snapshot.Provenance.ServerVersion != "v1.37.0" {
		return errors.New("collect: snapshot provenance is invalid")
	}
	if len(snapshot.Resources) != 7 {
		return errors.New("collect: expected exactly seven allowlisted observed resources")
	}
	for _, key := range []string{"apps/v1/deployments", "apps/v1/replicasets", "v1/pods", "v1/services", "discovery.k8s.io/v1/endpointslices", configMapGVR} {
		if !numericResourceVersion(snapshot.Provenance.ResourceVersions[key]) {
			return errors.New("collect: an actual list resourceVersion is missing")
		}
	}
	expected := []struct {
		kind, apiVersion, name, uid, resourceVersion string
	}{
		{"Deployment", "apps/v1", ready.deployment.Name, string(ready.deployment.UID), ready.deployment.ResourceVersion},
		{"ReplicaSet", "apps/v1", ready.replicaSet.Name, string(ready.replicaSet.UID), ready.replicaSet.ResourceVersion},
		{"Pod", "v1", ready.pod.Name, string(ready.pod.UID), ready.pod.ResourceVersion},
		{"Service", "v1", ready.service.Name, string(ready.service.UID), ready.service.ResourceVersion},
		{"EndpointSlice", "discovery.k8s.io/v1", ready.slice.Name, string(ready.slice.UID), ready.slice.ResourceVersion},
		{"ConfigMap", "v1", ready.configMap.Name, string(ready.configMap.UID), ready.configMap.ResourceVersion},
	}
	observed := make(map[string]cluster.ObservedResource, len(expected))
	for _, expectedResource := range expected {
		resource, found := findObserved(snapshot.Resources, expectedResource.kind, expectedResource.name)
		if !found || resource.APIVersion != expectedResource.apiVersion || resource.Namespace != namespace ||
			resource.UID != expectedResource.uid || resource.ResourceVersion != expectedResource.resourceVersion ||
			!numericResourceVersion(resource.ResourceVersion) || resource.Source != "cluster" || resource.Context != restrictedContext {
			return errors.New("collect: observed resource identity, provenance, UID, or resourceVersion mismatch")
		}
		if _, err := time.Parse(time.RFC3339Nano, resource.ObservedAt); err != nil {
			return errors.New("collect: observed timestamp is invalid")
		}
		observed[expectedResource.kind] = resource
	}
	var deployment appsv1.Deployment
	var replicaSet appsv1.ReplicaSet
	var pod corev1.Pod
	var service corev1.Service
	var slice discoveryv1.EndpointSlice
	if json.Unmarshal(observed["Deployment"].Raw, &deployment) != nil ||
		json.Unmarshal(observed["ReplicaSet"].Raw, &replicaSet) != nil ||
		json.Unmarshal(observed["Pod"].Raw, &pod) != nil ||
		json.Unmarshal(observed["Service"].Raw, &service) != nil ||
		json.Unmarshal(observed["EndpointSlice"].Raw, &slice) != nil {
		return errors.New("collect: observed raw objects could not be decoded")
	}
	if !controlledBy(&replicaSet, deployment.UID) || !controlledBy(&pod, replicaSet.UID) || !controlledBy(&slice, service.UID) ||
		deployment.Spec.Replicas == nil || *deployment.Spec.Replicas != 1 || len(deployment.Spec.Template.Spec.Containers) != 1 ||
		deployment.Spec.Template.Spec.Containers[0].Image != "nginx:1.27" || service.Spec.Selector["app"] != "web" ||
		pod.Status.Phase != corev1.PodRunning || !sliceTargetsReadyPod(&slice, &pod) {
		return errors.New("collect: observed workload, owner chain, Running phase, or EndpointSlice target UID is invalid")
	}
	encoded, err := json.Marshal(snapshot)
	if err != nil {
		return errors.New("collect: snapshot safety scan failed")
	}
	if bytes.Contains(encoded, []byte(canaryName)) || bytes.Contains(encoded, []byte(canaryValue)) {
		return errors.New("collect: helper output contained Secret canary data")
	}
	return nil
}

func findObserved(resources []cluster.ObservedResource, kind, name string) (cluster.ObservedResource, bool) {
	for _, resource := range resources {
		if resource.Kind == kind && resource.Name == name {
			return resource, true
		}
	}
	return cluster.ObservedResource{}, false
}

func numericResourceVersion(value string) bool {
	parsed, err := strconv.ParseUint(value, 10, 64)
	return err == nil && parsed > 0 && strconv.FormatUint(parsed, 10) == value
}

func resourceVersionAfter(value, previous string) bool {
	valueNumber, valueErr := strconv.ParseUint(value, 10, 64)
	previousNumber, previousErr := strconv.ParseUint(previous, 10, 64)
	return valueErr == nil && previousErr == nil && valueNumber > previousNumber
}

func verifyWatchLifecycle(ctx context.Context, admin kubernetes.Interface, namespace, kubeconfig, snapshotRV string) error {
	if !numericResourceVersion(snapshotRV) {
		return errors.New("watch: actual snapshot ConfigMap resourceVersion is missing")
	}
	watchContext, cancelWatch := context.WithCancel(ctx)
	defer cancelWatch()
	events := make(chan cluster.WatchEvent, 64)
	done := make(chan *cluster.Error, 1)
	go func() {
		done <- cluster.Watch(watchContext, cluster.WatchRequest{
			Kubeconfig: kubeconfig, Context: restrictedContext, Namespace: namespace,
			ResourceVersions: map[string]string{configMapGVR: snapshotRV},
		}, func(event cluster.WatchEvent) bool {
			events <- event
			return true
		})
	}()

	created, err := admin.CoreV1().ConfigMaps(namespace).Create(ctx, &corev1.ConfigMap{
		ObjectMeta: metav1.ObjectMeta{Name: "watch-lifecycle"}, Data: map[string]string{"phase": "added"},
	}, metav1.CreateOptions{})
	if err != nil {
		return errors.New("watch: test-only admin ADDED mutation failed")
	}
	added, err := awaitEvent(events, done, 15*time.Second, func(event cluster.WatchEvent) bool {
		return event.Type == "ADDED" && event.Resource != nil && event.Resource.Name == created.Name
	})
	if err != nil || !validWatchResource(added, created.UID, created.ResourceVersion, namespace) {
		return errors.New("watch: ADDED did not preserve actual ConfigMap UID/resourceVersion")
	}
	created.Data["phase"] = "modified"
	updated, err := admin.CoreV1().ConfigMaps(namespace).Update(ctx, created, metav1.UpdateOptions{})
	if err != nil {
		return errors.New("watch: test-only admin MODIFIED mutation failed")
	}
	modified, err := awaitEvent(events, done, 15*time.Second, func(event cluster.WatchEvent) bool {
		return event.Type == "MODIFIED" && event.Resource != nil && event.Resource.Name == updated.Name
	})
	if err != nil || !validWatchResource(modified, updated.UID, updated.ResourceVersion, namespace) {
		return errors.New("watch: MODIFIED did not preserve actual ConfigMap UID/resourceVersion")
	}
	if err := admin.CoreV1().ConfigMaps(namespace).Delete(ctx, created.Name, metav1.DeleteOptions{}); err != nil {
		return errors.New("watch: test-only admin DELETED mutation failed")
	}
	deleted, err := awaitEvent(events, done, 15*time.Second, func(event cluster.WatchEvent) bool {
		return event.Type == "DELETED" && event.Resource != nil && event.Resource.Name == created.Name
	})
	if err != nil || deleted.Resource == nil || deleted.Resource.UID != string(created.UID) ||
		!resourceVersionAfter(deleted.ResourceVersion, modified.ResourceVersion) || deleted.Resource.ResourceVersion != deleted.ResourceVersion {
		return errors.New("watch: DELETED did not preserve actual ConfigMap UID/resourceVersion")
	}
	fmt.Println("PASS watch-lifecycle events=3")

	timeoutStarted := time.Now()
	reconnect, err := awaitEvent(events, done, 45*time.Second, func(event cluster.WatchEvent) bool {
		return event.Type == "RECONNECT" && event.GVR == configMapGVR
	})
	if err != nil || !numericResourceVersion(reconnect.ResourceVersion) || reconnect.Status == "" ||
		(reconnect.ResourceVersion != deleted.ResourceVersion && !resourceVersionAfter(reconnect.ResourceVersion, deleted.ResourceVersion)) ||
		time.Since(timeoutStarted) < 20*time.Second {
		return errors.New("watch: server-side timeout did not produce a retained-RV RECONNECT at or after the deleted event")
	}
	afterReconnect, err := admin.CoreV1().ConfigMaps(namespace).Create(ctx, &corev1.ConfigMap{
		ObjectMeta: metav1.ObjectMeta{Name: "watch-after-reconnect"}, Data: map[string]string{"phase": "reconnected"},
	}, metav1.CreateOptions{})
	if err != nil {
		return errors.New("watch: test-only admin post-reconnect mutation failed")
	}
	reconnected, err := awaitEvent(events, done, 15*time.Second, func(event cluster.WatchEvent) bool {
		return event.Type == "ADDED" && event.Resource != nil && event.Resource.Name == afterReconnect.Name
	})
	if err != nil || !validWatchResource(reconnected, afterReconnect.UID, afterReconnect.ResourceVersion, namespace) {
		return errors.New("watch: post-RECONNECT ADDED did not preserve actual ConfigMap UID/resourceVersion")
	}
	fmt.Println("PASS watch-reconnect reconnects=1 events=1")

	cancelWatch()
	select {
	case watchErr := <-done:
		if watchErr != nil {
			return fmt.Errorf("watch: cancellation failed (%s)", watchErr.Code)
		}
	case <-time.After(5 * time.Second):
		return errors.New("watch: cancellation did not release the helper")
	}
	fmt.Println("PASS watch-cleanup cancelled=1")
	return nil
}

func awaitEvent(events <-chan cluster.WatchEvent, done <-chan *cluster.Error, timeout time.Duration, matches func(cluster.WatchEvent) bool) (cluster.WatchEvent, error) {
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	for {
		select {
		case event := <-events:
			encoded, err := json.Marshal(event)
			if err != nil || bytes.Contains(encoded, []byte(canaryName)) || bytes.Contains(encoded, []byte(canaryValue)) {
				return cluster.WatchEvent{}, errors.New("unsafe watch event")
			}
			if matches(event) {
				return event, nil
			}
		case watchErr := <-done:
			if watchErr != nil {
				return cluster.WatchEvent{}, fmt.Errorf("watch ended (%s)", watchErr.Code)
			}
			return cluster.WatchEvent{}, errors.New("watch ended early")
		case <-timer.C:
			return cluster.WatchEvent{}, errors.New("watch event deadline exceeded")
		}
	}
}

func validWatchResource(event cluster.WatchEvent, uid types.UID, resourceVersion, namespace string) bool {
	return event.GVR == configMapGVR && event.ResourceVersion == resourceVersion && event.Resource != nil &&
		event.Resource.Kind == "ConfigMap" && event.Resource.APIVersion == "v1" && event.Resource.Namespace == namespace &&
		event.Resource.UID == string(uid) && event.Resource.ResourceVersion == resourceVersion && numericResourceVersion(resourceVersion) &&
		event.Resource.Source == "cluster" && event.Resource.Context == restrictedContext
}

func cleanupTestResources(admin kubernetes.Interface, namespace, discoveryName, tokenName, temporaryDirectory string) error {
	failed := false
	if temporaryDirectory != "" {
		if err := os.RemoveAll(temporaryDirectory); err != nil {
			failed = true
		}
	}
	if admin != nil && namespace != "" {
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		if tokenName != "" {
			if err := admin.CoreV1().Secrets(namespace).Delete(ctx, tokenName, metav1.DeleteOptions{}); err != nil && !apierrors.IsNotFound(err) {
				failed = true
			}
		}
		if err := admin.CoreV1().Namespaces().Delete(ctx, namespace, metav1.DeleteOptions{}); err != nil && !apierrors.IsNotFound(err) {
			failed = true
		}
	}
	if admin != nil && discoveryName != "" {
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		if err := admin.RbacV1().ClusterRoleBindings().Delete(ctx, discoveryName, metav1.DeleteOptions{}); err != nil && !apierrors.IsNotFound(err) {
			failed = true
		}
		if err := admin.RbacV1().ClusterRoles().Delete(ctx, discoveryName, metav1.DeleteOptions{}); err != nil && !apierrors.IsNotFound(err) {
			failed = true
		}
	}
	if failed {
		return errors.New("cleanup: test namespace, token Secret, RBAC, or temporary files could not be deleted")
	}
	return nil
}

func cleanupKindCluster() error {
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	deleteCommand := exec.CommandContext(ctx, "kind", "delete", "cluster", "--name", kindClusterName)
	deleteCommand.Stdout = io.Discard
	deleteCommand.Stderr = io.Discard
	if err := deleteCommand.Run(); err != nil {
		return errors.New("cleanup: kind delete cluster failed")
	}
	listCommand := exec.CommandContext(ctx, "kind", "get", "clusters")
	listCommand.Stderr = io.Discard
	output, err := listCommand.Output()
	if err != nil || strings.TrimSpace(string(output)) != "" {
		return errors.New("cleanup: kind clusters remain after deletion")
	}
	return nil
}
