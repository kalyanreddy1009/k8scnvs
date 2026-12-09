// SPDX-License-Identifier: AGPL-3.0-only
package cluster

import (
	"context"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"

	"k8s.io/client-go/discovery"
	"k8s.io/client-go/rest"
)

func TestBoundedDiscoveryFiltersAndDeduplicates(t *testing.T) {
	var mu sync.Mutex
	requests := map[string]int{}
	server := httptest.NewTLSServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		mu.Lock()
		requests[request.URL.Path]++
		mu.Unlock()
		switch request.URL.Path {
		case "/api":
			writeTestJSON(t, writer, map[string]any{"kind": "APIVersions", "apiVersion": "v1", "versions": []string{"v1"}})
		case "/apis":
			writeTestJSON(t, writer, map[string]any{
				"kind": "APIGroupList", "apiVersion": "v1",
				"groups": []any{
					map[string]any{"name": "evil.example", "versions": []any{map[string]any{"groupVersion": "evil.example/v1", "version": "v1"}}, "preferredVersion": map[string]any{"groupVersion": "evil.example/v1", "version": "v1"}},
					map[string]any{"name": "apps", "versions": []any{map[string]any{"groupVersion": "apps/v1", "version": "v1"}}, "preferredVersion": map[string]any{"groupVersion": "apps/v1", "version": "v1"}},
					map[string]any{"name": "apps", "versions": []any{map[string]any{"groupVersion": "apps/v1", "version": "v1"}}, "preferredVersion": map[string]any{"groupVersion": "apps/v1", "version": "v1"}},
				},
			})
		case "/api/v1":
			writeTestJSON(t, writer, map[string]any{"kind": "APIResourceList", "apiVersion": "v1", "groupVersion": "v1", "resources": []any{
				map[string]any{"name": "configmaps", "singularName": "configmap", "namespaced": true, "kind": "ConfigMap", "verbs": []string{"get", "list", "watch"}},
				map[string]any{"name": "configmaps", "singularName": "configmap", "namespaced": true, "kind": "ConfigMap", "verbs": []string{"get", "list", "watch"}},
			}})
		case "/apis/apps/v1":
			writeTestJSON(t, writer, map[string]any{"kind": "APIResourceList", "apiVersion": "v1", "groupVersion": "apps/v1", "resources": []any{
				map[string]any{"name": "deployments", "singularName": "deployment", "namespaced": true, "kind": "Deployment", "verbs": []string{"get", "list", "watch"}},
			}})
		default:
			t.Errorf("unexpected discovery request to non-allowlisted endpoint: %s", request.URL.Path)
			writer.WriteHeader(http.StatusNotFound)
		}
	}))
	defer server.Close()

	client, err := discovery.NewDiscoveryClientForConfigAndClient(&rest.Config{Host: server.URL}, server.Client())
	if err != nil {
		t.Fatal(err)
	}
	lists, partial, err := boundedDiscovery(context.Background(), client)
	if err != nil || partial {
		t.Fatalf("bounded discovery returned partial=%v error=%v", partial, err)
	}
	targets := discoverTargets(lists)
	if len(targets) != 2 {
		t.Fatalf("duplicate or non-allowlisted targets were returned: %+v", targets)
	}
	if targets[0].kind != "Deployment" || targets[1].kind != "ConfigMap" {
		t.Fatalf("unexpected target ordering: %+v", targets)
	}
	mu.Lock()
	defer mu.Unlock()
	if requests["/apis/evil.example/v1"] != 0 {
		t.Fatal("non-allowlisted group/version endpoint was requested")
	}
	for _, path := range []string{"/api", "/apis", "/api/v1", "/apis/apps/v1"} {
		if requests[path] != 1 {
			t.Fatalf("expected exactly one request to %s, got %d", path, requests[path])
		}
	}
}
