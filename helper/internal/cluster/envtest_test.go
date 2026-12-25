// SPDX-License-Identifier: AGPL-3.0-only
package cluster

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	corev1 "k8s.io/api/core/v1"
	rbacv1 "k8s.io/api/rbac/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/rest"
	"k8s.io/client-go/tools/clientcmd"
	"sigs.k8s.io/controller-runtime/pkg/envtest"
)

func TestEnvtestRestrictiveReadOnlyCollection(t *testing.T) {
	assets := os.Getenv("KUBEBUILDER_ASSETS")
	if assets == "" {
		assets = filepath.Join(os.Getenv("LOCALAPPDATA"), "kubebuilder-envtest", "k8s", "1.37.0-windows-amd64")
	}
	for _, binary := range []string{"kube-apiserver.exe", "etcd.exe", "kubectl.exe"} {
		if _, err := os.Stat(filepath.Join(assets, binary)); err != nil {
			t.Fatalf("pinned envtest asset %s is unavailable: %v", binary, err)
		}
	}

	environment := &envtest.Environment{
		BinaryAssetsDirectory:    assets,
		ControlPlaneStartTimeout: 45 * time.Second,
		ControlPlaneStopTimeout:  20 * time.Second,
	}
	adminConfig, err := environment.Start()
	if err != nil {
		t.Fatalf("start real envtest control plane: %v", err)
	}
	t.Cleanup(func() {
		if err := environment.Stop(); err != nil {
			t.Errorf("stop envtest control plane: %v", err)
		}
	})
	admin, err := kubernetes.NewForConfig(adminConfig)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	created := make(map[string]*corev1.ConfigMap, 5)
	for _, name := range []string{"observed-a", "observed-b", "observed-c", "observed-d", "observed-e"} {
		object, createErr := admin.CoreV1().ConfigMaps("default").Create(ctx, &corev1.ConfigMap{
			ObjectMeta: metav1.ObjectMeta{Name: name, Namespace: "default"},
			Data:       map[string]string{"visible": "actual-" + name},
		}, metav1.CreateOptions{FieldManager: "envtest-fixture"})
		if createErr != nil {
			t.Fatalf("create ConfigMap fixture: %v", createErr)
		}
		created[name] = object
	}
	if _, err := admin.CoreV1().Secrets("default").Create(ctx, &corev1.Secret{
		ObjectMeta: metav1.ObjectMeta{Name: "must-not-be-read", Namespace: "default"},
		Data:       map[string][]byte{"credential": []byte("ENVTEST-SECRET-CANARY-5bd1")},
	}, metav1.CreateOptions{}); err != nil {
		t.Fatal("create Secret fixture failed")
	}

	role := &rbacv1.Role{ObjectMeta: metav1.ObjectMeta{Name: "k8scnvs-reader", Namespace: "default"}, Rules: []rbacv1.PolicyRule{
		{APIGroups: []string{""}, Resources: []string{"pods", "configmaps"}, Verbs: []string{"get", "list", "watch"}},
	}}
	if _, err := admin.RbacV1().Roles("default").Create(ctx, role, metav1.CreateOptions{}); err != nil {
		t.Fatal(err)
	}
	binding := &rbacv1.RoleBinding{ObjectMeta: metav1.ObjectMeta{Name: "k8scnvs-reader", Namespace: "default"}, Subjects: []rbacv1.Subject{{Kind: "User", Name: "k8scnvs-envtest-reader", APIGroup: rbacv1.GroupName}}, RoleRef: rbacv1.RoleRef{Kind: "Role", Name: role.Name, APIGroup: rbacv1.GroupName}}
	if _, err := admin.RbacV1().RoleBindings("default").Create(ctx, binding, metav1.CreateOptions{}); err != nil {
		t.Fatal(err)
	}
	discoveryRole := &rbacv1.ClusterRole{ObjectMeta: metav1.ObjectMeta{Name: "k8scnvs-envtest-discovery"}, Rules: []rbacv1.PolicyRule{
		{NonResourceURLs: []string{"/api", "/api/*", "/apis", "/apis/*", "/version"}, Verbs: []string{"get"}},
	}}
	if _, err := admin.RbacV1().ClusterRoles().Create(ctx, discoveryRole, metav1.CreateOptions{}); err != nil {
		t.Fatal(err)
	}
	discoveryBinding := &rbacv1.ClusterRoleBinding{ObjectMeta: metav1.ObjectMeta{Name: "k8scnvs-envtest-discovery"}, Subjects: []rbacv1.Subject{{Kind: "User", Name: "k8scnvs-envtest-reader", APIGroup: rbacv1.GroupName}}, RoleRef: rbacv1.RoleRef{Kind: "ClusterRole", Name: discoveryRole.Name, APIGroup: rbacv1.GroupName}}
	if _, err := admin.RbacV1().ClusterRoleBindings().Create(ctx, discoveryBinding, metav1.CreateOptions{}); err != nil {
		t.Fatal(err)
	}

	user, err := environment.AddUser(envtest.User{Name: "k8scnvs-envtest-reader"}, &rest.Config{QPS: 50, Burst: 100})
	if err != nil {
		t.Fatalf("provision official envtest user: %v", err)
	}
	restrictedClient, err := kubernetes.NewForConfig(user.Config())
	if err != nil {
		t.Fatal(err)
	}
	if _, secretErr := restrictedClient.CoreV1().Secrets("default").List(ctx, metav1.ListOptions{Limit: 1}); !apierrors.IsForbidden(secretErr) {
		t.Fatal("restrictive test identity unexpectedly has Secret list access")
	}
	if secretWatch, secretErr := restrictedClient.CoreV1().Secrets("default").Watch(ctx, metav1.ListOptions{}); secretWatch != nil {
		secretWatch.Stop()
		t.Fatal("restrictive test identity unexpectedly opened a Secret watch")
	} else if !apierrors.IsForbidden(secretErr) {
		t.Fatal("restrictive test identity unexpectedly has Secret watch access")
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
	rawConfig = []byte(writeConfig(t, parsed))

	audit := &requestAudit{}
	result, helperErr := collect(ctx, string(rawConfig), parsed.CurrentContext, "", collectOptions{pageSize: 2, wrapTransport: audit.wrap})
	if helperErr != nil {
		t.Fatalf("restricted real-cluster collection returned %s: %s", helperErr.Code, helperErr.Message)
	}
	if len(result.Resources) != len(created) {
		t.Fatalf("collected %d resources, want exactly the %d readable ConfigMaps", len(result.Resources), len(created))
	}
	encoded, err := json.Marshal(result)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(encoded), "ENVTEST-SECRET-CANARY-5bd1") || strings.Contains(string(encoded), "must-not-be-read") {
		t.Fatal("Secret fixture data or identity entered the helper result")
	}
	for _, resource := range result.Resources {
		if resource.Kind == "Secret" || resource.Kind == "SecretList" {
			t.Fatal("helper returned a Secret resource")
		}
		expected := created[resource.Name]
		if expected == nil {
			t.Fatalf("unexpected observed resource %s/%s", resource.Kind, resource.Name)
		}
		if resource.UID != string(expected.UID) || resource.ResourceVersion != expected.ResourceVersion || resource.Generation != expected.Generation {
			t.Fatalf("observed metadata differs from API object for %s", resource.Name)
		}
		var raw map[string]any
		if err := json.Unmarshal(resource.Raw, &raw); err != nil {
			t.Fatal(err)
		}
		if _, found := raw["metadata"].(map[string]any)["managedFields"]; found {
			t.Fatal("managedFields survived real API collection")
		}
		if raw["data"].(map[string]any)["visible"] != expected.Data["visible"] {
			t.Fatalf("raw object differs from real API object for %s", resource.Name)
		}
	}
	if !strings.HasPrefix(result.Provenance.ServerVersion, "v1.37.") {
		t.Fatalf("unexpected real API server version %q", result.Provenance.ServerVersion)
	}
	accessWarning := false
	for _, warning := range result.Warnings {
		if warning.Code != "ACCESS_DENIED" {
			continue
		}
		accessWarning = true
		if name := strings.TrimPrefix(warning.Message, "the supplied identity is not allowed to list "); name == "" || name == warning.Message {
			t.Fatalf("access warning does not name the resource: %q", warning.Message)
		}
	}
	if !accessWarning {
		t.Fatal("restrictive RBAC partial availability was not reported")
	}
	audit.assertReadOnlyAndSecretFree(t)
	if !audit.closed {
		t.Fatal("disconnect cleanup did not close idle API connections")
	}
	runEnvtestWatchLifecycle(t, admin, string(rawConfig), parsed.CurrentContext, result.Provenance.ResourceVersions["v1/configmaps"])
}

type auditedRequest struct {
	method string
	url    *url.URL
	status int
}

type requestAudit struct {
	mu       sync.Mutex
	requests []auditedRequest
	closed   bool
}

func (audit *requestAudit) wrap(base http.RoundTripper) http.RoundTripper {
	return &auditTransport{base: base, audit: audit}
}

func (audit *requestAudit) assertReadOnlyAndSecretFree(t *testing.T) {
	t.Helper()
	audit.mu.Lock()
	defer audit.mu.Unlock()
	configMapPages := 0
	continuations := 0
	sawDiscovery := false
	for _, request := range audit.requests {
		if request.method != http.MethodGet {
			t.Fatalf("helper sent non-GET method %s to the real API server", request.method)
		}
		path := request.url.Path
		if strings.Contains(path, "/secrets") || strings.HasSuffix(path, "/secrets") {
			t.Fatal("helper requested a Secret or SecretList from the real API server")
		}
		sawDiscovery = sawDiscovery || path == "/api" || path == "/apis" || path == "/api/v1"
		if path == "/api/v1/namespaces/default/configmaps" {
			configMapPages++
			if request.url.Query().Get("limit") != "2" {
				t.Fatal("test page size was not sent to the real API server")
			}
			if request.url.Query().Get("continue") != "" {
				continuations++
			}
		}
	}
	if !sawDiscovery {
		t.Fatal("helper did not perform real API discovery")
	}
	if configMapPages < 3 || continuations < 2 {
		t.Fatalf("real API paging was not exercised: pages=%d continuations=%d", configMapPages, continuations)
	}
}

type auditTransport struct {
	base  http.RoundTripper
	audit *requestAudit
}

func (transport *auditTransport) RoundTrip(request *http.Request) (*http.Response, error) {
	transport.audit.mu.Lock()
	copiedURL := *request.URL
	transport.audit.requests = append(transport.audit.requests, auditedRequest{method: request.Method, url: &copiedURL})
	transport.audit.mu.Unlock()
	response, err := transport.base.RoundTrip(request)
	transport.audit.mu.Lock()
	if response != nil {
		transport.audit.requests[len(transport.audit.requests)-1].status = response.StatusCode
	}
	transport.audit.mu.Unlock()
	return response, err
}

func (transport *auditTransport) CloseIdleConnections() {
	transport.audit.mu.Lock()
	transport.audit.closed = true
	transport.audit.mu.Unlock()
	if closer, ok := transport.base.(interface{ CloseIdleConnections() }); ok {
		closer.CloseIdleConnections()
	}
}
