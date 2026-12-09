// SPDX-License-Identifier: AGPL-3.0-only
package cluster

import (
	"testing"

	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime/schema"
)

func TestObserveResourceUsesCanonicalClusterScopeID(t *testing.T) {
	target := resourceTarget{
		gvr:        schema.GroupVersionResource{Version: "v1", Resource: "namespaces"},
		apiVersion: "v1",
		kind:       "Namespace",
		namespaced: false,
	}
	object := &unstructured.Unstructured{Object: map[string]any{
		"apiVersion": "v1",
		"kind":       "Namespace",
		"metadata": map[string]any{
			"name":            "default",
			"uid":             "namespace-uid",
			"resourceVersion": "17",
			"generation":      int64(1),
		},
	}}
	resource, matches, err := observeResource(target, object, "selected", "2026-12-06T12:00:00Z")
	if err != nil || !matches {
		t.Fatalf("cluster-scoped object was rejected: matches=%v err=%v", matches, err)
	}
	if resource.ID != "core/Namespace/<cluster>/default" {
		t.Fatalf("cluster-scoped ID is not canonical: %q", resource.ID)
	}
	if resource.Namespace != "" {
		t.Fatalf("actual empty namespace was not preserved: %q", resource.Namespace)
	}
}
