// SPDX-License-Identifier: AGPL-3.0-only
package cluster

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"k8s.io/client-go/tools/clientcmd"
)

func TestValidateWatchResourceVersions(t *testing.T) {
	valid := map[string]string{"v1/configmaps": "0", "apps/v1/deployments": "18446744073709551615"}
	if err := validateWatchResourceVersions(valid); err != nil {
		t.Fatalf("valid snapshot resourceVersions rejected: %+v", err)
	}
	for _, versions := range []map[string]string{
		nil,
		{"v1/configmaps": ""},
		{"v1/configmaps": "01"},
		{"v1/configmaps": "-1"},
		{"v1/configmaps": "18446744073709551616"},
		{"v1/secrets": "1"},
		{"v1/configmaps/status": "1"},
		{"example.com/v1/widgets": "1"},
	} {
		if err := validateWatchResourceVersions(versions); err == nil || err.Code != "INVALID_REQUEST" {
			t.Fatalf("invalid resourceVersions accepted: %+v", versions)
		}
	}
	if err := validateWatchResourceVersions(map[string]string{}); err != nil {
		t.Fatal("an empty map must select all watchable snapshot resources from resourceVersion zero")
	}
}

func TestWatchRejectsInvalidNamespaceBeforeCredentials(t *testing.T) {
	watchErr := watch(context.Background(), WatchRequest{Context: "selected", Namespace: "INVALID", ResourceVersions: map[string]string{}}, watchOptions{}, func(WatchEvent) bool { return true })
	if watchErr == nil || watchErr.Code != "INVALID_NAMESPACE" {
		t.Fatalf("invalid direct watch namespace returned %+v", watchErr)
	}
}

func TestWatchUsesDynamicResumeAndIgnoresStaleEvents(t *testing.T) {
	var watchCalls atomic.Int32
	server := httptest.NewTLSServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		if request.URL.Path == "/api/v1" {
			writeTestJSON(t, writer, map[string]any{"apiVersion": "v1", "kind": "APIResourceList", "groupVersion": "v1", "resources": []any{map[string]any{"name": "configmaps", "singularName": "configmap", "namespaced": true, "kind": "ConfigMap", "verbs": []string{"get", "list", "watch"}}}})
			return
		}
		if request.URL.Path == "/api/v1/namespaces/default/configmaps" && request.URL.Query().Get("watch") == "true" {
			watchCalls.Add(1)
			if request.Method != http.MethodGet || request.URL.Query().Get("resourceVersion") != "10" || request.URL.Query().Get("allowWatchBookmarks") != "true" {
				t.Errorf("dynamic watch lost its read-only resume/bookmark controls: %s %s", request.Method, request.URL.RawQuery)
			}
			writer.Header().Set("Content-Type", "application/json")
			flusher := writer.(http.Flusher)
			for _, event := range []map[string]any{
				{"type": "BOOKMARK", "object": map[string]any{"apiVersion": "v1", "kind": "ConfigMap", "metadata": map[string]any{"resourceVersion": "9"}}},
				{"type": "MODIFIED", "object": watchTestObject("stale", "9")},
				{"type": "MODIFIED", "object": watchTestObject("fresh", "12")},
				{"type": "ADDED", "object": watchTestObject("out-of-order", "11")},
				{"type": "BOOKMARK", "object": map[string]any{"apiVersion": "v1", "kind": "ConfigMap", "metadata": map[string]any{"resourceVersion": "13"}}},
			} {
				if err := json.NewEncoder(writer).Encode(event); err != nil {
					t.Errorf("encode TLS watch fixture: %v", err)
					return
				}
				flusher.Flush()
			}
			<-request.Context().Done()
			return
		}
		fakeAPIHandler("", nil)(writer, request)
	}))
	defer server.Close()

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	events := []WatchEvent{}
	err := watch(ctx, WatchRequest{Kubeconfig: kubeconfigForTLSServer(t, server, "token"), Context: "selected", ResourceVersions: map[string]string{"v1/configmaps": "10"}}, watchOptions{timeoutSeconds: 5, reconnectBackoff: time.Millisecond}, func(event WatchEvent) bool {
		events = append(events, event)
		if event.Type == "BOOKMARK" && event.ResourceVersion == "13" {
			cancel()
		}
		return true
	})
	if err != nil {
		t.Fatalf("watch returned %s: %s", err.Code, err.Message)
	}
	if watchCalls.Load() != 1 || len(events) != 2 || events[0].Type != "MODIFIED" || events[0].Resource == nil || events[0].Resource.Name != "fresh" || events[0].Resource.ResourceVersion != "12" || events[1].Type != "BOOKMARK" || events[1].ResourceVersion != "13" {
		t.Fatalf("stale events escaped or fresh events were lost: calls=%d events=%+v", watchCalls.Load(), events)
	}
	if events[0].ObservedAt == "" || events[0].Resource.ObservedAt == "" || events[0].Resource.Source != "cluster" || events[0].Resource.Context != "selected" {
		t.Fatal("watch observation provenance is incomplete")
	}
}

func TestWatchInitialEventsDoesNotDropDescendingResourceVersions(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		if request.URL.Path == "/api/v1" {
			writeTestJSON(t, writer, map[string]any{"apiVersion": "v1", "kind": "APIResourceList", "groupVersion": "v1", "resources": []any{map[string]any{"name": "configmaps", "singularName": "configmap", "namespaced": true, "kind": "ConfigMap", "verbs": []string{"get", "list", "watch"}}}})
			return
		}
		if request.URL.Path == "/api/v1/namespaces/default/configmaps" && request.URL.Query().Get("watch") == "true" {
			if request.URL.Query().Get("sendInitialEvents") != "true" || request.URL.Query().Get("resourceVersionMatch") != "NotOlderThan" {
				t.Errorf("RV-zero watch did not request initial events: %s", request.URL.RawQuery)
			}
			writer.Header().Set("Content-Type", "application/json")
			flusher := writer.(http.Flusher)
			for _, event := range []map[string]any{
				{"type": "ADDED", "object": watchTestObject("initial-high", "12")},
				{"type": "ADDED", "object": watchTestObject("initial-low", "11")},
				{"type": "BOOKMARK", "object": map[string]any{"apiVersion": "v1", "kind": "ConfigMap", "metadata": map[string]any{"resourceVersion": "13", "annotations": map[string]any{"k8s.io/initial-events-end": "true"}}}},
				{"type": "ADDED", "object": watchTestObject("fresh", "14")},
			} {
				if err := json.NewEncoder(writer).Encode(event); err != nil {
					t.Errorf("encode initial-events fixture: %v", err)
					return
				}
				flusher.Flush()
			}
			<-request.Context().Done()
			return
		}
		fakeAPIHandler("", nil)(writer, request)
	}))
	defer server.Close()

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	events := []WatchEvent{}
	err := watch(ctx, WatchRequest{Kubeconfig: kubeconfigForTLSServer(t, server, "token"), Context: "selected", ResourceVersions: map[string]string{"v1/configmaps": "0"}}, watchOptions{timeoutSeconds: 5, reconnectBackoff: time.Millisecond}, func(event WatchEvent) bool {
		events = append(events, event)
		if event.Type == "ADDED" && event.Resource != nil && event.Resource.Name == "fresh" {
			cancel()
		}
		return true
	})
	if err != nil {
		t.Fatalf("initial-events watch returned %s: %s", err.Code, err.Message)
	}
	if len(events) != 4 || events[0].Resource == nil || events[0].Resource.Name != "initial-high" || events[1].Resource == nil || events[1].Resource.Name != "initial-low" || events[2].Type != "BOOKMARK" || events[2].ResourceVersion != "13" || events[3].Resource == nil || events[3].Resource.Name != "fresh" {
		t.Fatalf("initial objects were dropped or reordered: %+v", events)
	}
}

func TestWatchReconnectIsBoundedAndErrorsAreSanitized(t *testing.T) {
	const token = "WATCH-CREDENTIAL-CANARY-41d2"
	var watchCalls atomic.Int32
	server := httptest.NewTLSServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		if request.URL.Path == "/api/v1" {
			writeTestJSON(t, writer, map[string]any{"apiVersion": "v1", "kind": "APIResourceList", "groupVersion": "v1", "resources": []any{map[string]any{"name": "configmaps", "singularName": "configmap", "namespaced": true, "kind": "ConfigMap", "verbs": []string{"get", "list", "watch"}}}})
			return
		}
		if request.URL.Path == "/api/v1/namespaces/default/configmaps" && request.URL.Query().Get("watch") == "true" {
			watchCalls.Add(1)
			writer.WriteHeader(http.StatusInternalServerError)
			_, _ = writer.Write([]byte(`{"kind":"Status","apiVersion":"v1","status":"Failure","message":"` + token + `","reason":"InternalError","code":500}`))
			return
		}
		fakeAPIHandler("", nil)(writer, request)
	}))
	defer server.Close()

	events := []WatchEvent{}
	err := watch(context.Background(), WatchRequest{Kubeconfig: kubeconfigForTLSServer(t, server, token), Context: "selected", ResourceVersions: map[string]string{"v1/configmaps": "10"}}, watchOptions{timeoutSeconds: 3, reconnectBackoff: time.Millisecond}, func(event WatchEvent) bool {
		events = append(events, event)
		return true
	})
	if err == nil || err.Code != "CLUSTER_UNAVAILABLE" || strings.Contains(err.Message, token) || strings.Contains(err.Message, server.URL) {
		t.Fatalf("unsafe terminal watch error: %+v", err)
	}
	if watchCalls.Load() != 4 || len(events) != 3 {
		t.Fatalf("watch did not stop after exactly three reconnect attempts: calls=%d events=%d", watchCalls.Load(), len(events))
	}
	for _, event := range events {
		if event.Type != "RECONNECT" || event.Status == "" || event.ObservedAt == "" || strings.Contains(event.Status, token) {
			t.Fatalf("unsafe reconnect event: %+v", event)
		}
	}
}

func TestWatchRepeatedServerTimeoutsAreBounded(t *testing.T) {
	var watchCalls atomic.Int32
	server := httptest.NewTLSServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		if request.URL.Path == "/api/v1" {
			writeTestJSON(t, writer, map[string]any{"apiVersion": "v1", "kind": "APIResourceList", "groupVersion": "v1", "resources": []any{map[string]any{"name": "configmaps", "singularName": "configmap", "namespaced": true, "kind": "ConfigMap", "verbs": []string{"get", "list", "watch"}}}})
			return
		}
		if request.URL.Path == "/api/v1/namespaces/default/configmaps" && request.URL.Query().Get("watch") == "true" {
			watchCalls.Add(1)
			writer.Header().Set("Content-Type", "application/json")
			writer.WriteHeader(http.StatusOK)
			writer.(http.Flusher).Flush()
			return
		}
		fakeAPIHandler("", nil)(writer, request)
	}))
	defer server.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	events := []WatchEvent{}
	err := watch(ctx, WatchRequest{Kubeconfig: kubeconfigForTLSServer(t, server, "token"), Context: "selected", ResourceVersions: map[string]string{"v1/configmaps": "10"}}, watchOptions{timeoutSeconds: 3, reconnectBackoff: time.Millisecond}, func(event WatchEvent) bool {
		events = append(events, event)
		return true
	})
	if err == nil || err.Code != "CLUSTER_UNAVAILABLE" {
		t.Fatalf("repeated server-side closures were not terminally reported: %+v", err)
	}
	if watchCalls.Load() != 4 || len(events) != 3 {
		t.Fatalf("normal watch closures were not limited to three reconnects: calls=%d events=%d", watchCalls.Load(), len(events))
	}
	for _, event := range events {
		if event.Type != "RECONNECT" || event.ResourceVersion != "10" {
			t.Fatalf("reconnect lost the last good resourceVersion: %+v", event)
		}
	}
}

func TestWatchExpiredRelistUsesBoundedChunksAndResumes(t *testing.T) {
	var watchCalls atomic.Int32
	resumed := make(chan struct{})
	server := httptest.NewTLSServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		if request.URL.Path == "/api/v1" {
			writeTestJSON(t, writer, map[string]any{"apiVersion": "v1", "kind": "APIResourceList", "groupVersion": "v1", "resources": []any{map[string]any{"name": "configmaps", "singularName": "configmap", "namespaced": true, "kind": "ConfigMap", "verbs": []string{"get", "list", "watch"}}}})
			return
		}
		if request.URL.Path == "/api/v1/namespaces/default/configmaps" && request.URL.Query().Get("watch") == "true" {
			call := watchCalls.Add(1)
			if call == 1 {
				writer.Header().Set("Content-Type", "application/json")
				writer.WriteHeader(http.StatusGone)
				_ = json.NewEncoder(writer).Encode(map[string]any{"kind": "Status", "apiVersion": "v1", "status": "Failure", "message": "expired", "reason": "Expired", "code": http.StatusGone})
				return
			}
			if request.URL.Query().Get("resourceVersion") != "20" {
				t.Errorf("watch did not resume from chunked relist RV: %s", request.URL.RawQuery)
			}
			close(resumed)
			writer.Header().Set("Content-Type", "application/json")
			writer.WriteHeader(http.StatusOK)
			writer.(http.Flusher).Flush()
			<-request.Context().Done()
			return
		}
		if request.URL.Path == "/api/v1/namespaces/default/configmaps" {
			first := watchTestObject("large-a", "18")
			first["data"] = map[string]string{"payload": strings.Repeat("a", 600*1024)}
			second := watchTestObject("large-b", "19")
			second["data"] = map[string]string{"payload": strings.Repeat("b", 600*1024)}
			writeTestJSON(t, writer, map[string]any{"apiVersion": "v1", "kind": "ConfigMapList", "metadata": map[string]any{"resourceVersion": "20"}, "items": []any{first, second}})
			return
		}
		fakeAPIHandler("", nil)(writer, request)
	}))
	defer server.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	events := []WatchEvent{}
	err := watch(ctx, WatchRequest{Kubeconfig: kubeconfigForTLSServer(t, server, "token"), Context: "selected", ResourceVersions: map[string]string{"v1/configmaps": "1"}}, watchOptions{timeoutSeconds: 30, reconnectBackoff: time.Millisecond}, func(event WatchEvent) bool {
		events = append(events, event)
		if event.Type == "RELIST" && event.Complete != nil && *event.Complete {
			go func() {
				<-resumed
				cancel()
			}()
		}
		return true
	})
	if err != nil {
		t.Fatalf("chunked relist returned %s: %s", err.Code, err.Message)
	}
	if len(events) != 2 {
		t.Fatalf("large relist did not split into two chunks: %+v", events)
	}
	for index, event := range events {
		if event.Type != "RELIST" || event.GVR != "v1/configmaps" || event.ResourceVersion != "20" || event.Chunk != index+1 || event.Complete == nil || *event.Complete != (index == 1) || event.Resources == nil || len(*event.Resources) != 1 {
			t.Fatalf("invalid relist chunk %d: %+v", index, event)
		}
		event.JobID = strings.Repeat("j", 128)
		encoded, marshalErr := json.Marshal(event)
		if marshalErr != nil || len(encoded)+1 > MaxWatchEventBytes {
			t.Fatalf("chunk %d exceeds the NDJSON event cap: bytes=%d err=%v", index, len(encoded)+1, marshalErr)
		}
	}
	if watchCalls.Load() != 2 {
		t.Fatalf("chunked relist did not resume exactly once: %d", watchCalls.Load())
	}
}

func TestWatchConcurrentRelistsAreContiguousAndResponsive(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		switch request.URL.Path {
		case "/api/v1":
			writeTestJSON(t, writer, map[string]any{"apiVersion": "v1", "kind": "APIResourceList", "groupVersion": "v1", "resources": []any{map[string]any{"name": "configmaps", "singularName": "configmap", "namespaced": true, "kind": "ConfigMap", "verbs": []string{"get", "list", "watch"}}}})
			return
		case "/apis":
			writeTestJSON(t, writer, map[string]any{"apiVersion": "v1", "kind": "APIGroupList", "groups": []any{map[string]any{"name": "apps", "versions": []any{map[string]any{"groupVersion": "apps/v1", "version": "v1"}}, "preferredVersion": map[string]any{"groupVersion": "apps/v1", "version": "v1"}}}})
			return
		case "/apis/apps/v1":
			writeTestJSON(t, writer, map[string]any{"apiVersion": "v1", "kind": "APIResourceList", "groupVersion": "apps/v1", "resources": []any{map[string]any{"name": "deployments", "singularName": "deployment", "namespaced": true, "kind": "Deployment", "verbs": []string{"get", "list", "watch"}}}})
			return
		case "/api/v1/namespaces/default/configmaps", "/apis/apps/v1/namespaces/default/deployments":
			apiVersion, kind, resourceName, payload := "v1", "ConfigMap", "configmap", "a"
			listKind := "ConfigMapList"
			if strings.Contains(request.URL.Path, "deployments") {
				apiVersion, kind, resourceName, payload = "apps/v1", "Deployment", "deployment", "b"
				listKind = "DeploymentList"
			}
			if request.URL.Query().Get("watch") == "true" {
				writer.Header().Set("Content-Type", "application/json")
				if request.URL.Query().Get("resourceVersion") == "1" {
					writer.WriteHeader(http.StatusGone)
					_ = json.NewEncoder(writer).Encode(map[string]any{"kind": "Status", "apiVersion": "v1", "status": "Failure", "message": "expired", "reason": "Expired", "code": http.StatusGone})
					return
				}
				if request.URL.Query().Get("resourceVersion") != "20" {
					t.Errorf("watch resumed from the wrong resourceVersion: %s", request.URL.RawQuery)
				}
				_ = json.NewEncoder(writer).Encode(map[string]any{"type": "BOOKMARK", "object": map[string]any{"apiVersion": apiVersion, "kind": kind, "metadata": map[string]any{"resourceVersion": "21"}}})
				writer.(http.Flusher).Flush()
				<-request.Context().Done()
				return
			}
			items := make([]any, 2)
			for index := range items {
				object := watchTestObject(fmt.Sprintf("%s-%d", resourceName, index), "19")
				object["apiVersion"] = apiVersion
				object["kind"] = kind
				object["data"] = map[string]string{"payload": strings.Repeat(payload, 600*1024)}
				items[index] = object
			}
			writeTestJSON(t, writer, map[string]any{"apiVersion": apiVersion, "kind": listKind, "metadata": map[string]any{"resourceVersion": "20"}, "items": items})
			return
		default:
			fakeAPIHandler("", nil)(writer, request)
		}
	}))
	defer server.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	otherFirstChunk := make(chan struct{})
	var otherFirstChunkOnce sync.Once
	var eventsMu sync.Mutex
	events := []WatchEvent{}
	firstChunkGVR := ""
	bookmarkCount := 0
	watchErr := watch(ctx, WatchRequest{Kubeconfig: kubeconfigForTLSServer(t, server, "token"), Context: "selected", ResourceVersions: map[string]string{"v1/configmaps": "1", "apps/v1/deployments": "1"}}, watchOptions{timeoutSeconds: 30, reconnectBackoff: time.Millisecond}, func(event WatchEvent) bool {
		eventsMu.Lock()
		events = append(events, event)
		waitForOtherTarget := false
		if event.Type == "RELIST" && event.Chunk == 1 {
			if firstChunkGVR == "" {
				firstChunkGVR = event.GVR
				waitForOtherTarget = true
			} else if event.GVR != firstChunkGVR {
				otherFirstChunkOnce.Do(func() { close(otherFirstChunk) })
			}
		}
		if event.Type == "BOOKMARK" {
			bookmarkCount++
		}
		allTargetsResponsive := bookmarkCount == 2
		eventsMu.Unlock()
		if waitForOtherTarget {
			select {
			case <-otherFirstChunk:
			case <-time.After(100 * time.Millisecond):
			}
		}
		if allTargetsResponsive {
			cancel()
		}
		return true
	})
	if watchErr != nil {
		t.Fatalf("concurrent relists returned %s: %s", watchErr.Code, watchErr.Message)
	}
	eventsMu.Lock()
	defer eventsMu.Unlock()
	if len(events) != 6 || bookmarkCount != 2 {
		t.Fatalf("relisted targets did not remain responsive: events=%+v bookmarks=%d", events, bookmarkCount)
	}
	positions := map[string][]int{}
	for index, event := range events {
		if event.Type == "RELIST" {
			positions[event.GVR] = append(positions[event.GVR], index)
		}
	}
	for _, gvr := range []string{"v1/configmaps", "apps/v1/deployments"} {
		chunks := positions[gvr]
		if len(chunks) != 2 || chunks[1] != chunks[0]+1 {
			t.Fatalf("%s RELIST chunks interleaved with unrelated events: events=%+v", gvr, events)
		}
		for index, position := range chunks {
			event := events[position]
			if event.Chunk != index+1 || event.Complete == nil || *event.Complete != (index == 1) {
				t.Fatalf("%s chunks are out of order: events=%+v", gvr, events)
			}
		}
	}
}

func TestBuildRelistEventsHonorsCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	originalNow := observedNow
	observedNow = func() string {
		cancel()
		return "2026-01-01T00:00:00Z"
	}
	defer func() {
		observedNow = originalNow
		cancel()
	}()
	resources := []ObservedResource{{Name: "cancelled", Raw: json.RawMessage(`{"data":"value"}`)}}
	events, buildErr := buildRelistEvents(ctx, "v1/configmaps", "20", resources)
	if buildErr == nil || buildErr.Code != "REQUEST_CANCELLED" || events != nil {
		t.Fatalf("cancelled relist returned events=%+v err=%+v", events, buildErr)
	}
}

func TestBuildRelistEventsLargeEvenlyDistributedInput(t *testing.T) {
	raw := json.RawMessage(`{"data":"` + strings.Repeat("x", 14*1024) + `"}`)
	if len(raw)*MaxObjects > maxCollectedRawBytes {
		t.Fatal("large relist fixture exceeds the 7 MiB raw-object cap")
	}
	resources := make([]ObservedResource, MaxObjects)
	for index := range resources {
		resources[index] = ObservedResource{Name: fmt.Sprintf("resource-%03d", index), ResourceVersion: "20", Raw: raw}
	}
	events, buildErr := buildRelistEvents(context.Background(), "v1/configmaps", "20", resources)
	if buildErr != nil {
		t.Fatalf("large evenly distributed relist failed: %s: %s", buildErr.Code, buildErr.Message)
	}
	if len(events) < 2 {
		t.Fatalf("large relist produced only %d chunk", len(events))
	}
	seen := 0
	for index, event := range events {
		if event.Type != "RELIST" || event.GVR != "v1/configmaps" || event.ResourceVersion != "20" || event.Chunk != index+1 || event.Complete == nil || *event.Complete != (index == len(events)-1) || event.Resources == nil {
			t.Fatalf("invalid large relist chunk %d: %+v", index, event)
		}
		event.JobID = strings.Repeat("j", 128)
		encoded, err := json.Marshal(event)
		if err != nil || len(encoded)+1 > MaxWatchEventBytes {
			t.Fatalf("large relist chunk %d exceeds the exact envelope cap: bytes=%d err=%v", index, len(encoded)+1, err)
		}
		for _, resource := range *event.Resources {
			if resource.Name != fmt.Sprintf("resource-%03d", seen) {
				t.Fatalf("resource %d is out of order: %q", seen, resource.Name)
			}
			seen++
		}
	}
	if seen != MaxObjects {
		t.Fatalf("large relist emitted %d resources, want %d", seen, MaxObjects)
	}
}

func TestRelistChunkUsesTheExactMeasuredEnvelope(t *testing.T) {
	const shortTimestamp = "2026-01-01T00:00:00Z"
	resource := ObservedResource{Raw: json.RawMessage(`{"apiVersion":"v1","kind":"ConfigMap","metadata":{"name":"boundary"},"data":{"payload":""}}`)}
	resources := []ObservedResource{resource}
	complete := false
	measured := WatchEvent{JobID: strings.Repeat("j", 128), Type: "RELIST", GVR: "v1/configmaps", ResourceVersion: "20", Chunk: 1, Complete: &complete, ObservedAt: shortTimestamp, Resources: &resources}
	encoded, err := json.Marshal(measured)
	if err != nil {
		t.Fatal(err)
	}
	padding := MaxWatchEventBytes - len(encoded) - 1
	if padding < 1 {
		t.Fatal("relist fixture exceeded the event cap before padding")
	}
	resource.Raw = json.RawMessage(strings.Replace(string(resource.Raw), `"payload":""`, `"payload":"`+strings.Repeat("x", padding)+`"`, 1))
	resources[0] = resource
	encoded, err = json.Marshal(measured)
	if err != nil || len(encoded)+1 != MaxWatchEventBytes {
		t.Fatalf("exact-limit fixture size is %d, want %d: %v", len(encoded)+1, MaxWatchEventBytes, err)
	}

	originalNow := observedNow
	calls := 0
	observedNow = func() string {
		calls++
		if calls == 1 {
			return shortTimestamp
		}
		return "2026-01-01T00:00:00.123456789Z"
	}
	defer func() { observedNow = originalNow }()
	events, buildErr := buildRelistEvents(context.Background(), "v1/configmaps", "20", resources)
	if buildErr != nil {
		t.Fatalf("exact-limit relist failed: %s: %s", buildErr.Code, buildErr.Message)
	}
	if calls != 1 {
		t.Fatalf("fitted and emitted chunks used different timestamps: %d clock reads", calls)
	}
	for _, event := range events {
		event.JobID = strings.Repeat("j", 128)
		encoded, err = json.Marshal(event)
		if err != nil || len(encoded)+1 > MaxWatchEventBytes {
			t.Fatalf("emitted envelope differs from fitted envelope: bytes=%d err=%v", len(encoded)+1, err)
		}
	}
}

func TestWatchTLSVerificationIsMandatory(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(fakeAPIHandler("", nil)))
	defer server.Close()
	const token = "WATCH-TLS-CANARY-901c"
	raw := kubeconfigForTLSServer(t, server, token)
	parsed, err := clientcmd.Load([]byte(raw))
	if err != nil {
		t.Fatal(err)
	}
	parsed.Clusters["cluster"].CertificateAuthorityData = nil
	raw = writeConfig(t, parsed)
	watchErr := watch(context.Background(), WatchRequest{Kubeconfig: raw, Context: "selected", ResourceVersions: map[string]string{"v1/configmaps": "1"}}, watchOptions{}, func(WatchEvent) bool { return true })
	if watchErr == nil || strings.Contains(watchErr.Message, token) || strings.Contains(watchErr.Message, server.URL) || strings.Contains(watchErr.Message, "certificate") {
		t.Fatalf("unsafe TLS watch failure: %+v", watchErr)
	}
}

func watchTestObject(name, resourceVersion string) map[string]any {
	return map[string]any{"apiVersion": "v1", "kind": "ConfigMap", "metadata": map[string]any{"name": name, "namespace": "default", "uid": "uid-" + name, "resourceVersion": resourceVersion, "generation": 1}, "data": map[string]string{"name": name}}
}
