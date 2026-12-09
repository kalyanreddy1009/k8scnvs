// SPDX-License-Identifier: AGPL-3.0-only
// Test-only envtest lifecycle for Playwright. It is not part of the application API.
package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	appsv1 "k8s.io/api/apps/v1"
	corev1 "k8s.io/api/core/v1"
	discoveryv1 "k8s.io/api/discovery/v1"
	rbacv1 "k8s.io/api/rbac/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/rest"
	"k8s.io/client-go/tools/clientcmd"
	"k8scnvs.local/helper/internal/isolate"
	"sigs.k8s.io/controller-runtime/pkg/envtest"
)

type ready struct {
	KubeconfigPath      string `json:"kubeconfigPath"`
	AdminKubeconfigPath string `json:"adminKubeconfigPath"`
	Context             string `json:"context"`
	Namespace           string `json:"namespace"`
	ServerVersion       string `json:"serverVersion"`
}

func main() {
	readyFile := flag.String("ready-file", "", "private JSON file written after the real control plane is ready")
	flag.Parse()
	if *readyFile == "" {
		panic("ready-file is required")
	}
	assets := os.Getenv("KUBEBUILDER_ASSETS")
	if assets == "" {
		assets = filepath.Join(os.Getenv("LOCALAPPDATA"), "kubebuilder-envtest", "k8s", "1.37.0-windows-amd64")
	}
	environment := &envtest.Environment{BinaryAssetsDirectory: assets, ControlPlaneStartTimeout: 60 * time.Second, ControlPlaneStopTimeout: 20 * time.Second}
	adminConfig, err := environment.Start()
	if err != nil {
		panic(err)
	}
	defer func() {
		if err := environment.Stop(); err != nil {
			panic(err)
		}
	}()
	admin, err := kubernetes.NewForConfig(adminConfig)
	if err != nil {
		panic(err)
	}
	ctx := context.Background()
	podTemplate := corev1.PodTemplateSpec{ObjectMeta: metav1.ObjectMeta{Labels: map[string]string{"app": "web"}}, Spec: corev1.PodSpec{Containers: []corev1.Container{{Name: "app", Image: "nginx:1.27"}}}}
	deployment := &appsv1.Deployment{
		ObjectMeta: metav1.ObjectMeta{Name: "web", Namespace: "default", UID: "fixture-deployment-uid"},
		Spec:       appsv1.DeploymentSpec{Selector: &metav1.LabelSelector{MatchLabels: map[string]string{"app": "web"}}, Template: podTemplate},
	}
	createdDeployment, err := admin.AppsV1().Deployments("default").Create(ctx, deployment, metav1.CreateOptions{})
	if err != nil {
		panic(err)
	}
	deployment = createdDeployment
	replicaSet := &appsv1.ReplicaSet{
		ObjectMeta: metav1.ObjectMeta{Name: "web-abc", Namespace: "default", UID: "fixture-rs-uid", OwnerReferences: []metav1.OwnerReference{{APIVersion: "apps/v1", Kind: "Deployment", Name: "web", UID: deployment.UID}}},
		Spec:       appsv1.ReplicaSetSpec{Selector: &metav1.LabelSelector{MatchLabels: map[string]string{"app": "web"}}, Template: podTemplate},
	}
	createdReplicaSet, err := admin.AppsV1().ReplicaSets("default").Create(ctx, replicaSet, metav1.CreateOptions{})
	if err != nil {
		panic(err)
	}
	replicaSet = createdReplicaSet
	pod := &corev1.Pod{ObjectMeta: metav1.ObjectMeta{Name: "web-abc-1", Namespace: "default", UID: "fixture-pod-uid", Labels: map[string]string{"app": "web"}, OwnerReferences: []metav1.OwnerReference{{APIVersion: "apps/v1", Kind: "ReplicaSet", Name: "web-abc", UID: replicaSet.UID}}}, Spec: corev1.PodSpec{Containers: []corev1.Container{{Name: "app", Image: "nginx:1.27"}}}}
	createdPod, err := admin.CoreV1().Pods("default").Create(ctx, pod, metav1.CreateOptions{})
	if err != nil {
		panic(err)
	}
	pod = createdPod
	if _, err := admin.CoreV1().Services("default").Create(ctx, &corev1.Service{ObjectMeta: metav1.ObjectMeta{Name: "web", Namespace: "default", UID: "fixture-service-uid"}, Spec: corev1.ServiceSpec{Selector: map[string]string{"app": "web"}, Ports: []corev1.ServicePort{{Port: 80}}}}, metav1.CreateOptions{}); err != nil {
		panic(err)
	}
	if _, err := admin.DiscoveryV1().EndpointSlices("default").Create(ctx, &discoveryv1.EndpointSlice{
		ObjectMeta:  metav1.ObjectMeta{Name: "web-slice", Namespace: "default", UID: "fixture-slice-uid", Labels: map[string]string{"kubernetes.io/service-name": "web"}},
		AddressType: discoveryv1.AddressTypeIPv4,
		Endpoints:   []discoveryv1.Endpoint{{Addresses: []string{"10.0.0.8"}, TargetRef: &corev1.ObjectReference{Kind: "Pod", Name: pod.Name, Namespace: "default", UID: pod.UID}}},
	}, metav1.CreateOptions{}); err != nil {
		panic(err)
	}
	for _, name := range []string{"observed-a", "observed-b", "observed-c", "observed-d", "observed-e"} {
		if _, err := admin.CoreV1().ConfigMaps("default").Create(ctx, &corev1.ConfigMap{ObjectMeta: metav1.ObjectMeta{Name: name, Namespace: "default"}, Data: map[string]string{"visible": "actual-" + name}}, metav1.CreateOptions{}); err != nil {
			panic(err)
		}
	}
	if _, err := admin.CoreV1().Secrets("default").Create(ctx, &corev1.Secret{ObjectMeta: metav1.ObjectMeta{Name: "must-not-be-read", Namespace: "default"}, Data: map[string][]byte{"credential": []byte("ENVTEST-SECRET-CANARY-5bd1")}}, metav1.CreateOptions{}); err != nil {
		panic(err)
	}

	role := &rbacv1.Role{ObjectMeta: metav1.ObjectMeta{Name: "k8scnvs-reader", Namespace: "default"}, Rules: []rbacv1.PolicyRule{
		{APIGroups: []string{""}, Resources: []string{"pods", "configmaps", "services", "endpointslices"}, Verbs: []string{"get", "list", "watch"}},
		{APIGroups: []string{"apps"}, Resources: []string{"deployments", "replicasets"}, Verbs: []string{"get", "list", "watch"}},
		{APIGroups: []string{"discovery.k8s.io"}, Resources: []string{"endpointslices"}, Verbs: []string{"get", "list", "watch"}},
	}}
	if _, err := admin.RbacV1().Roles("default").Create(ctx, role, metav1.CreateOptions{}); err != nil {
		panic(err)
	}
	binding := &rbacv1.RoleBinding{ObjectMeta: metav1.ObjectMeta{Name: "k8scnvs-reader", Namespace: "default"}, Subjects: []rbacv1.Subject{{Kind: "User", Name: "k8scnvs-envtest-reader", APIGroup: rbacv1.GroupName}}, RoleRef: rbacv1.RoleRef{Kind: "Role", Name: role.Name, APIGroup: rbacv1.GroupName}}
	if _, err := admin.RbacV1().RoleBindings("default").Create(ctx, binding, metav1.CreateOptions{}); err != nil {
		panic(err)
	}
	discoveryRole := &rbacv1.ClusterRole{
		ObjectMeta: metav1.ObjectMeta{Name: "k8scnvs-envtest-discovery"},
		Rules: []rbacv1.PolicyRule{{
			NonResourceURLs: []string{"/api", "/api/*", "/apis", "/apis/*", "/version"},
			Verbs:           []string{"get"},
		}},
	}
	if _, err := admin.RbacV1().ClusterRoles().Create(ctx, discoveryRole, metav1.CreateOptions{}); err != nil {
		panic(err)
	}
	discoveryBinding := &rbacv1.ClusterRoleBinding{
		ObjectMeta: metav1.ObjectMeta{Name: "k8scnvs-envtest-discovery"},
		Subjects:   []rbacv1.Subject{{Kind: "User", Name: "k8scnvs-envtest-reader", APIGroup: rbacv1.GroupName}},
		RoleRef:    rbacv1.RoleRef{Kind: "ClusterRole", Name: discoveryRole.Name, APIGroup: rbacv1.GroupName},
	}
	if _, err := admin.RbacV1().ClusterRoleBindings().Create(ctx, discoveryBinding, metav1.CreateOptions{}); err != nil {
		panic(err)
	}

	user, err := environment.AddUser(envtest.User{Name: "k8scnvs-envtest-reader"}, &rest.Config{QPS: 50, Burst: 100})
	if err != nil {
		panic(err)
	}
	rawConfig, err := user.KubeConfig()
	if err != nil {
		panic(err)
	}
	parsed, err := clientcmd.Load(rawConfig)
	if err != nil {
		panic(err)
	}
	parsed.Contexts[parsed.CurrentContext].Namespace = "default"
	rawConfig, err = clientcmd.Write(*parsed)
	if err != nil {
		panic(err)
	}
	kubeconfigPath := filepath.Join(filepath.Dir(*readyFile), "kubeconfig.yaml")
	if err := isolate.WritePrivateFileAtomic(kubeconfigPath, rawConfig); err != nil {
		panic(err)
	}
	adminKubeconfigPath := filepath.Join(filepath.Dir(*readyFile), "admin-kubeconfig.yaml")
	if err := isolate.WritePrivateFileAtomic(adminKubeconfigPath, environment.KubeConfig); err != nil {
		panic(err)
	}
	content, err := json.Marshal(ready{KubeconfigPath: kubeconfigPath, AdminKubeconfigPath: adminKubeconfigPath, Context: parsed.CurrentContext, Namespace: "default", ServerVersion: "v1.37.0"})
	if err != nil {
		panic(err)
	}
	if err := isolate.WritePrivateFileAtomic(*readyFile, content); err != nil {
		panic(err)
	}
	fmt.Println("envtest fixture ready")
	signals, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	<-signals.Done()
}
