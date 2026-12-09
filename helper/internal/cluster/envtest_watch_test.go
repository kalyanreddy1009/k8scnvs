// SPDX-License-Identifier: AGPL-3.0-only
package cluster

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	corev1 "k8s.io/api/core/v1"
	rbacv1 "k8s.io/api/rbac/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	watchapi "k8s.io/apimachinery/pkg/watch"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/rest"
	"k8s.io/client-go/tools/clientcmd"
	"sigs.k8s.io/controller-runtime/pkg/envtest"
)

func runEnvtestWatchLifecycle(t *testing.T, admin kubernetes.Interface, rawConfig, contextName, snapshotResourceVersion string) {
	t.Helper()
	if !validNumericResourceVersion(snapshotResourceVersion) || snapshotResourceVersion == "0" {
		t.Fatalf("snapshot did not provide a real ConfigMap list resourceVersion: %q", snapshotResourceVersion)
	}
	audit := &requestAudit{}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	events := make(chan WatchEvent, 32)
	done := make(chan *Error, 1)
	go func() {
		done <- watch(ctx, WatchRequest{Kubeconfig: rawConfig, Context: contextName, ResourceVersions: map[string]string{"v1/configmaps": snapshotResourceVersion}}, watchOptions{timeoutSeconds: 5, reconnectBackoff: 10 * time.Millisecond, wrapTransport: audit.wrap}, func(event WatchEvent) bool {
			events <- event
			return true
		})
	}()

	created, err := admin.CoreV1().ConfigMaps("default").Create(context.Background(), &corev1.ConfigMap{ObjectMeta: metav1.ObjectMeta{Name: "watch-lifecycle", Namespace: "default"}, Data: map[string]string{"phase": "added"}}, metav1.CreateOptions{FieldManager: "envtest-watch-fixture"})
	if err != nil {
		t.Fatalf("test-only admin create for watch failed: %v", err)
	}
	added := waitForWatchEvent(t, events, 8*time.Second, func(event WatchEvent) bool {
		return event.Type == "ADDED" && event.Resource != nil && event.Resource.Name == created.Name
	}, "real ADDED")
	assertLifecycleResource(t, added, string(created.UID), "added")

	created.Data["phase"] = "modified"
	updated, err := admin.CoreV1().ConfigMaps("default").Update(context.Background(), created, metav1.UpdateOptions{FieldManager: "envtest-watch-fixture"})
	if err != nil {
		t.Fatalf("test-only admin update for watch failed: %v", err)
	}
	modified := waitForWatchEvent(t, events, 5*time.Second, func(event WatchEvent) bool {
		return event.Type == "MODIFIED" && event.Resource != nil && event.Resource.Name == updated.Name
	}, "real MODIFIED")
	assertLifecycleResource(t, modified, string(updated.UID), "modified")
	if modified.Resource.ResourceVersion != updated.ResourceVersion {
		t.Fatal("MODIFIED did not preserve the API server resourceVersion")
	}

	if err := admin.CoreV1().ConfigMaps("default").Delete(context.Background(), created.Name, metav1.DeleteOptions{}); err != nil {
		t.Fatalf("test-only admin delete for watch failed: %v", err)
	}
	deleted := waitForWatchEvent(t, events, 5*time.Second, func(event WatchEvent) bool {
		return event.Type == "DELETED" && event.Resource != nil && event.Resource.Name == created.Name
	}, "real DELETED")
	assertLifecycleResource(t, deleted, string(created.UID), "modified")

	runEnvtestInitialBookmark(t, rawConfig, contextName)
	reconnect := waitForWatchEvent(t, events, 10*time.Second, func(event WatchEvent) bool { return event.Type == "RECONNECT" }, "timeout RECONNECT")
	if reconnect.Status == "" || reconnect.ResourceVersion == "" {
		t.Fatal("reconnect did not retain a safe status and last good resourceVersion")
	}
	afterReconnect, err := admin.CoreV1().ConfigMaps("default").Create(context.Background(), &corev1.ConfigMap{ObjectMeta: metav1.ObjectMeta{Name: "watch-after-reconnect", Namespace: "default"}, Data: map[string]string{"phase": "reconnected"}}, metav1.CreateOptions{FieldManager: "envtest-watch-fixture"})
	if err != nil {
		t.Fatalf("test-only admin create after reconnect failed: %v", err)
	}
	reconnected := waitForWatchEvent(t, events, 8*time.Second, func(event WatchEvent) bool {
		return event.Type == "ADDED" && event.Resource != nil && event.Resource.Name == "watch-after-reconnect"
	}, "post-timeout ADDED on the reconnected watch")
	assertLifecycleResource(t, reconnected, string(afterReconnect.UID), "reconnected")

	cancel()
	select {
	case watchErr := <-done:
		if watchErr != nil {
			t.Fatalf("cancelled envtest watch returned %s: %s", watchErr.Code, watchErr.Message)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("cancelling the real API watch did not release the helper")
	}
	audit.mu.Lock()
	defer audit.mu.Unlock()
	if !audit.closed {
		t.Fatal("watch cancellation did not close idle API connections")
	}
	watchCalls := 0
	for _, request := range audit.requests {
		if request.method != "GET" || strings.Contains(request.url.Path, "/secrets") {
			t.Fatal("watch used a non-GET or Secret API path")
		}
		if request.url.Query().Get("watch") != "true" {
			continue
		}
		watchCalls++
		if request.url.Query().Get("allowWatchBookmarks") != "true" || request.url.Query().Get("timeoutSeconds") != "5" {
			t.Fatal("real watch did not explicitly enable bookmarks and a short server timeout")
		}
		if watchCalls == 1 && request.url.Query().Get("resourceVersion") != snapshotResourceVersion {
			t.Fatal("first watch did not resume from the actual snapshot list resourceVersion")
		}
	}
	if watchCalls < 2 {
		t.Fatalf("server-side watch timeout did not cause a real second watch: calls=%d", watchCalls)
	}
}

func runEnvtestInitialBookmark(t *testing.T, rawConfig, contextName string) {
	t.Helper()
	audit := &requestAudit{}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	events := make(chan WatchEvent, 32)
	done := make(chan *Error, 1)
	initialNames := make(map[string]bool)
	go func() {
		done <- watch(ctx, WatchRequest{Kubeconfig: rawConfig, Context: contextName, ResourceVersions: map[string]string{"v1/configmaps": "0"}}, watchOptions{timeoutSeconds: 30, reconnectBackoff: 10 * time.Millisecond, wrapTransport: audit.wrap}, func(event WatchEvent) bool {
			if event.Type == "ADDED" && event.Resource != nil {
				initialNames[event.Resource.Name] = true
			}
			events <- event
			return true
		})
	}()
	bookmark := waitForWatchEvent(t, events, 8*time.Second, func(event WatchEvent) bool { return event.Type == "BOOKMARK" }, "real initial-events BOOKMARK")
	if !validNumericResourceVersion(bookmark.ResourceVersion) || bookmark.ResourceVersion == "0" {
		t.Fatal("real initial-events bookmark did not carry the API server resourceVersion")
	}
	for _, name := range []string{"observed-a", "observed-b", "observed-c", "observed-d", "observed-e"} {
		if !initialNames[name] {
			t.Fatalf("initial-events phase omitted existing ConfigMap %s", name)
		}
	}
	if len(initialNames) != 5 {
		t.Fatalf("initial-events phase returned unexpected objects: %d", len(initialNames))
	}
	cancel()
	select {
	case watchErr := <-done:
		if watchErr != nil {
			t.Fatalf("initial-events bookmark watch returned %s: %s", watchErr.Code, watchErr.Message)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("initial-events bookmark watch did not clean up")
	}
	audit.mu.Lock()
	defer audit.mu.Unlock()
	for _, request := range audit.requests {
		if request.method != "GET" || strings.Contains(request.url.Path, "/secrets") {
			t.Fatal("initial-events bookmark used a non-GET or Secret API path")
		}
		if request.url.Query().Get("watch") == "true" && (request.url.Query().Get("sendInitialEvents") != "true" || request.url.Query().Get("resourceVersionMatch") != "NotOlderThan") {
			t.Fatal("RV-zero watch did not request real initial-events bookmark semantics")
		}
	}
	if !audit.closed {
		t.Fatal("initial-events bookmark watch did not close idle connections")
	}
}

func TestEnvtestWatchExpiredResourceVersionRelistsAndResumes(t *testing.T) {
	assets := os.Getenv("KUBEBUILDER_ASSETS")
	if assets == "" {
		assets = filepath.Join(os.Getenv("LOCALAPPDATA"), "kubebuilder-envtest", "k8s", "1.37.0-windows-amd64")
	}
	for _, binary := range []string{"kube-apiserver.exe", "etcd.exe", "kubectl.exe"} {
		if _, err := os.Stat(filepath.Join(assets, binary)); err != nil {
			t.Fatalf("pinned envtest asset %s is unavailable: %v", binary, err)
		}
	}
	environment := &envtest.Environment{BinaryAssetsDirectory: assets, ControlPlaneStartTimeout: 45 * time.Second, ControlPlaneStopTimeout: 20 * time.Second}
	environment.ControlPlane.Etcd = &envtest.Etcd{}
	environment.ControlPlane.Etcd.Configure().Set("auto-compaction-mode", "periodic")
	environment.ControlPlane.Etcd.Configure().Set("auto-compaction-retention", "1s")
	// This expiry scenario must reach etcd's compacted history instead of being served from the API watch cache.
	environment.ControlPlane.GetAPIServer().Configure().Set("watch-cache-sizes", "configmaps#0")
	adminConfig, err := environment.Start()
	if err != nil {
		t.Fatalf("start compacting envtest control plane: %v", err)
	}
	t.Cleanup(func() {
		if err := environment.Stop(); err != nil {
			t.Errorf("stop compacting envtest control plane: %v", err)
		}
	})
	admin, err := kubernetes.NewForConfig(adminConfig)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	old, err := admin.CoreV1().ConfigMaps("default").Create(ctx, &corev1.ConfigMap{ObjectMeta: metav1.ObjectMeta{Name: "expired-old", Namespace: "default"}}, metav1.CreateOptions{FieldManager: "envtest-expiry-fixture"})
	if err != nil {
		t.Fatal(err)
	}
	oldResourceVersion := old.ResourceVersion
	if err := admin.CoreV1().ConfigMaps("default").Delete(ctx, old.Name, metav1.DeleteOptions{}); err != nil {
		t.Fatal(err)
	}
	expectedResources := DefaultPageSize + 3
	var currentA *corev1.ConfigMap
	for index := 0; index < expectedResources; index++ {
		object, createErr := admin.CoreV1().ConfigMaps("default").Create(ctx, &corev1.ConfigMap{ObjectMeta: metav1.ObjectMeta{Name: fmt.Sprintf("current-%03d", index), Namespace: "default"}, Data: map[string]string{"state": "current"}}, metav1.CreateOptions{FieldManager: "envtest-expiry-fixture"})
		if createErr != nil {
			t.Fatal(createErr)
		}
		if index == 0 {
			currentA = object
		}
	}
	rawConfig, contextName, restricted := newEnvtestWatchIdentity(t, environment, admin)
	// Let the pinned etcd perform real periodic compaction before resuming from the deleted object's RV.
	time.Sleep(3500 * time.Millisecond)
	probeTimeout := int64(5)
	probe, probeErr := restricted.CoreV1().ConfigMaps("default").Watch(ctx, metav1.ListOptions{ResourceVersion: oldResourceVersion, TimeoutSeconds: &probeTimeout})
	if probeErr != nil {
		if !isResourceExpired(probeErr) {
			t.Fatalf("old-RV probe failed without ResourceExpired: %v", probeErr)
		}
	} else {
		select {
		case event, open := <-probe.ResultChan():
			if !open || event.Type != watchapi.Error || !isResourceExpired(apierrors.FromObject(event.Object)) {
				t.Fatal("old resourceVersion did not produce a real API-server ResourceExpired watch event")
			}
		case <-time.After(8 * time.Second):
			t.Fatal("old resourceVersion did not produce a real API-server 410 watch response")
		}
		probe.Stop()
	}

	audit := &requestAudit{}
	watchCtx, cancel := context.WithCancel(context.Background())
	defer cancel()
	events := make(chan WatchEvent, 32)
	done := make(chan *Error, 1)
	go func() {
		done <- watch(watchCtx, WatchRequest{Kubeconfig: rawConfig, Context: contextName, ResourceVersions: map[string]string{"v1/configmaps": oldResourceVersion}}, watchOptions{timeoutSeconds: 30, reconnectBackoff: 10 * time.Millisecond, wrapTransport: audit.wrap}, func(event WatchEvent) bool {
			events <- event
			return true
		})
	}()
	relist := waitForWatchEvent(t, events, 15*time.Second, func(event WatchEvent) bool { return event.Type == "RELIST" }, "410-driven RELIST")
	if relist.Resources == nil || len(*relist.Resources) != expectedResources || relist.ResourceVersion == oldResourceVersion || !validNumericResourceVersion(relist.ResourceVersion) || relist.Chunk != 1 || relist.Complete == nil || !*relist.Complete {
		t.Fatal("410 recovery did not return the complete current list and a new list resourceVersion")
	}
	seen := map[string]bool{}
	for _, resource := range *relist.Resources {
		seen[resource.Name] = true
	}
	for index := 0; index < expectedResources; index++ {
		if !seen[fmt.Sprintf("current-%03d", index)] {
			t.Fatalf("RELIST omitted current ConfigMap %03d", index)
		}
	}

	currentA.Data["state"] = "after-relist"
	updated, err := admin.CoreV1().ConfigMaps("default").Update(ctx, currentA, metav1.UpdateOptions{FieldManager: "envtest-expiry-fixture"})
	if err != nil {
		t.Fatal(err)
	}
	modified := waitForWatchEvent(t, events, 8*time.Second, func(event WatchEvent) bool {
		return event.Type == "MODIFIED" && event.Resource != nil && event.Resource.Name == currentA.Name
	}, "post-RELIST MODIFIED")
	if modified.Resource.ResourceVersion != updated.ResourceVersion {
		t.Fatal("watch did not resume from the relist resourceVersion")
	}
	cancel()
	select {
	case watchErr := <-done:
		if watchErr != nil {
			t.Fatalf("410 test watch cancellation returned %s: %s", watchErr.Code, watchErr.Message)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("410 test watch did not clean up")
	}

	audit.mu.Lock()
	defer audit.mu.Unlock()
	watchCalls := 0
	relistPages := 0
	relistContinuations := 0
	startedFromExpiredRV := false
	resumedFromRelist := false
	for _, request := range audit.requests {
		if request.method != "GET" || strings.Contains(request.url.Path, "/secrets") {
			t.Fatal("410 recovery used a non-GET or Secret path")
		}
		if request.url.Path == "/api/v1/namespaces/default/configmaps" && request.url.Query().Get("watch") != "true" {
			relistPages++
			if request.url.Query().Get("continue") != "" {
				relistContinuations++
			}
		}
		if request.url.Query().Get("watch") == "true" {
			watchCalls++
			startedFromExpiredRV = startedFromExpiredRV || request.url.Query().Get("resourceVersion") == oldResourceVersion
			if watchCalls > 1 && request.url.Query().Get("resourceVersion") == relist.ResourceVersion {
				resumedFromRelist = true
			}
		}
	}
	if !startedFromExpiredRV {
		t.Fatal("helper did not request the actually expired resourceVersion")
	}
	if !resumedFromRelist {
		t.Fatal("post-410 dynamic watch did not use the new list resourceVersion")
	}
	if relistPages < 2 || relistContinuations < 1 {
		t.Fatalf("410 relist did not follow real pagination: pages=%d continuations=%d", relistPages, relistContinuations)
	}
	if !audit.closed {
		t.Fatal("410 watch cancellation did not close idle connections")
	}
}

func newEnvtestWatchIdentity(t *testing.T, environment *envtest.Environment, admin kubernetes.Interface) (string, string, kubernetes.Interface) {
	t.Helper()
	ctx := context.Background()
	role := &rbacv1.Role{ObjectMeta: metav1.ObjectMeta{Name: "k8scnvs-watch-reader", Namespace: "default"}, Rules: []rbacv1.PolicyRule{{APIGroups: []string{""}, Resources: []string{"configmaps"}, Verbs: []string{"get", "list", "watch"}}}}
	if _, err := admin.RbacV1().Roles("default").Create(ctx, role, metav1.CreateOptions{}); err != nil {
		t.Fatal(err)
	}
	binding := &rbacv1.RoleBinding{ObjectMeta: metav1.ObjectMeta{Name: role.Name, Namespace: "default"}, Subjects: []rbacv1.Subject{{Kind: "User", Name: "k8scnvs-envtest-reader", APIGroup: rbacv1.GroupName}}, RoleRef: rbacv1.RoleRef{Kind: "Role", Name: role.Name, APIGroup: rbacv1.GroupName}}
	if _, err := admin.RbacV1().RoleBindings("default").Create(ctx, binding, metav1.CreateOptions{}); err != nil {
		t.Fatal(err)
	}
	discoveryRole := &rbacv1.ClusterRole{ObjectMeta: metav1.ObjectMeta{Name: "k8scnvs-envtest-watch-discovery"}, Rules: []rbacv1.PolicyRule{{NonResourceURLs: []string{"/api", "/api/*", "/apis", "/apis/*", "/version"}, Verbs: []string{"get"}}}}
	if _, err := admin.RbacV1().ClusterRoles().Create(ctx, discoveryRole, metav1.CreateOptions{}); err != nil {
		t.Fatal(err)
	}
	discoveryBinding := &rbacv1.ClusterRoleBinding{ObjectMeta: metav1.ObjectMeta{Name: discoveryRole.Name}, Subjects: []rbacv1.Subject{{Kind: "User", Name: "k8scnvs-envtest-reader", APIGroup: rbacv1.GroupName}}, RoleRef: rbacv1.RoleRef{Kind: "ClusterRole", Name: discoveryRole.Name, APIGroup: rbacv1.GroupName}}
	if _, err := admin.RbacV1().ClusterRoleBindings().Create(ctx, discoveryBinding, metav1.CreateOptions{}); err != nil {
		t.Fatal(err)
	}
	user, err := environment.AddUser(envtest.User{Name: "k8scnvs-envtest-reader"}, &rest.Config{QPS: 50, Burst: 100})
	if err != nil {
		t.Fatal(err)
	}
	restricted, err := kubernetes.NewForConfig(user.Config())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := restricted.CoreV1().Secrets("default").List(ctx, metav1.ListOptions{Limit: 1}); !apierrors.IsForbidden(err) {
		t.Fatal("410 fixture identity unexpectedly has Secret list access")
	}
	rawConfig, err := user.KubeConfig()
	if err != nil {
		t.Fatal(err)
	}
	parsed, err := clientcmd.Load(rawConfig)
	if err != nil {
		t.Fatal(err)
	}
	parsed.Contexts[parsed.CurrentContext].Namespace = "default"
	return writeConfig(t, parsed), parsed.CurrentContext, restricted
}

func waitForWatchEvent(t *testing.T, events <-chan WatchEvent, timeout time.Duration, match func(WatchEvent) bool, description string) WatchEvent {
	t.Helper()
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	for {
		select {
		case event := <-events:
			if event.Type == "ERROR" && event.Error != nil {
				t.Fatalf("%s failed with %s: %s", description, event.Error.Code, event.Error.Message)
			}
			if match(event) {
				return event
			}
		case <-timer.C:
			t.Fatalf("timed out waiting for %s", description)
		}
	}
}

func assertLifecycleResource(t *testing.T, event WatchEvent, uid string, phase string) {
	t.Helper()
	if event.Resource == nil || string(event.Resource.UID) != string(uid) || event.Resource.ResourceVersion == "" || event.Resource.ObservedAt == "" || event.Resource.Source != "cluster" || event.ObservedAt == "" {
		t.Fatal("real watch event lost full observed-resource provenance")
	}
	var raw map[string]any
	if err := json.Unmarshal(event.Resource.Raw, &raw); err != nil {
		t.Fatal(err)
	}
	if raw["data"].(map[string]any)["phase"] != phase {
		t.Fatalf("watch event did not preserve real object phase %q", phase)
	}
	if _, found := raw["metadata"].(map[string]any)["managedFields"]; found {
		t.Fatal("managedFields survived watch observation")
	}
}
