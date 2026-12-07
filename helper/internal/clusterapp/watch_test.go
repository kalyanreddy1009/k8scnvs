package clusterapp

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"kubecanvas.local/helper/internal/cluster"
)

func TestWatchRejectsInvalidRequestsBeforeStarting(t *testing.T) {
	_, testServer, client := newTestServer(t, ServerConfig{})
	valid := `{"version":1,"jobId":"watch","operation":"cluster.watch","kubeconfig":"credential-canary","context":"selected","resourceVersions":{}}`
	tests := []string{
		`{}`,
		`{"version":1,"jobId":"watch","operation":"cluster.watch","kubeconfig":"credential-canary","context":"selected"}`,
		`{"version":1,"jobId":"watch","operation":"cluster.watch","kubeconfig":"credential-canary","context":"selected","resourceVersions":null}`,
		`{"version":1,"jobId":"watch","operation":"cluster.watch","kubeconfig":"credential-canary","context":"selected","resourceVersions":[]}`,
		`{"version":1,"jobId":"bad id","operation":"cluster.watch","kubeconfig":"credential-canary","context":"selected","resourceVersions":{}}`,
		`{"version":1,"jobId":"watch","operation":"cluster.snapshot","kubeconfig":"credential-canary","context":"selected","resourceVersions":{}}`,
		`{"version":1,"jobId":"watch","operation":"cluster.watch","kubeconfig":"credential-canary","context":"","resourceVersions":{}}`,
		`{"version":1,"jobId":"watch","operation":"cluster.watch","kubeconfig":"credential-canary","context":"selected","namespace":"INVALID","resourceVersions":{}}`,
	}
	for _, resourceVersion := range []string{"", "latest", "-1", "+1", "01", "1.5", "18446744073709551616"} {
		tests = append(tests, fmt.Sprintf(`{"version":1,"jobId":"watch","operation":"cluster.watch","kubeconfig":"credential-canary","context":"selected","resourceVersions":{"v1/configmaps":%q}}`, resourceVersion))
	}
	for _, gvr := range []string{"v1/secrets", "v1/pods/demo", "secrets", "apps/v1/unknown", "apps//deployments", "v1/configmaps/status"} {
		tests = append(tests, fmt.Sprintf(`{"version":1,"jobId":"watch","operation":"cluster.watch","kubeconfig":"credential-canary","context":"selected","resourceVersions":{%q:"1"}}`, gvr))
	}
	for _, body := range tests {
		response, responseBody := requestJSON(t, client, testServer.URL+"/v1/cluster/watch", http.MethodPost, []byte(body), nil)
		if response.StatusCode != http.StatusBadRequest {
			t.Fatalf("invalid watch request returned %d instead of 400: %s", response.StatusCode, body)
		}
		if string(responseBody) == "" || len(responseBody) > maxRequestBytes {
			t.Fatal("invalid watch request did not return a bounded stable error")
		}
	}
	response, _ := requestJSON(t, client, testServer.URL+"/v1/cluster/watch?resourceVersion=0", http.MethodPost, []byte(valid), nil)
	if response.StatusCode != http.StatusBadRequest {
		t.Fatal("watch accepted a query string")
	}
}

func TestWatchNDJSONContractAndSafeErrors(t *testing.T) {
	server, testServer, client := newTestServer(t, ServerConfig{})
	server.watch = func(_ context.Context, request cluster.WatchRequest, emit func(cluster.WatchEvent) bool) *cluster.Error {
		if request.Kubeconfig != "credential-canary" || request.Context != "selected" || request.Namespace != "default" || request.ResourceVersions["v1/configmaps"] != "42" {
			return &cluster.Error{Code: "INVALID_REQUEST", Message: "watch arguments invalid"}
		}
		resource := cluster.ObservedResource{ID: "core/ConfigMap/default/demo", APIVersion: "v1", Kind: "ConfigMap", Name: "demo", Namespace: "default", UID: "uid", ResourceVersion: "43", ObservedAt: "observed", Source: "cluster", Context: "selected", Raw: json.RawMessage(`{"apiVersion":"v1","kind":"ConfigMap","metadata":{"name":"demo"},"data":{"visible":"actual"}}`)}
		empty := []cluster.ObservedResource{}
		complete := true
		for _, event := range []cluster.WatchEvent{
			{Type: "ADDED", GVR: "v1/configmaps", ResourceVersion: "43", Resource: &resource},
			{Type: "BOOKMARK", GVR: "v1/configmaps", ResourceVersion: "44"},
			{Type: "RELIST", GVR: "v1/configmaps", ResourceVersion: "45", Chunk: 1, Complete: &complete, Resources: &empty},
			{Type: "RECONNECT", GVR: "v1/configmaps", ResourceVersion: "45", Status: "reconnecting"},
		} {
			if !emit(event) {
				break
			}
		}
		return &cluster.Error{Code: "CLUSTER_UNAVAILABLE", Message: "cluster watch ended safely", Retryable: true}
	}
	response, body := requestJSON(t, client, testServer.URL+"/v1/cluster/watch", http.MethodPost, []byte(validWatchBody("watch-contract", "42")), nil)
	if response.StatusCode != http.StatusOK || response.Header.Get("Content-Type") != "application/x-ndjson" || bytes.Contains(body, []byte("credential-canary")) {
		t.Fatalf("unsafe watch response: status=%d contentType=%s", response.StatusCode, response.Header.Get("Content-Type"))
	}
	events := decodeWatchEvents(t, body)
	if len(events) != 5 {
		t.Fatalf("got %d watch events, want five", len(events))
	}
	for _, event := range events {
		if event.JobID != "watch-contract" || event.ObservedAt == "" {
			t.Fatalf("event correlation/provenance missing: %+v", event)
		}
	}
	if events[0].Resource == nil || events[0].Resource.Name != "demo" || !bytes.Contains(events[0].Resource.Raw, []byte("actual")) || events[1].Type != "BOOKMARK" || events[2].Resources == nil || len(*events[2].Resources) != 0 || events[2].Chunk != 1 || events[2].Complete == nil || !*events[2].Complete || events[3].Status == "" || events[4].Error == nil || events[4].Error.Code != "CLUSTER_UNAVAILABLE" || !events[4].Error.Retryable {
		t.Fatalf("watch event contract is incomplete: %+v", events)
	}
}

func TestWatchNDJSONByteAndEventCaps(t *testing.T) {
	if maxWatchEventBytes != 1<<20 || maxWatchConnectionBytes != 9<<20 || maxWatchQueue != 256 || maxWatchEvents != 1024 || maxActiveWatchJobs != 2 {
		t.Fatal("watch transport limits changed unexpectedly")
	}
	t.Run("event bytes", func(t *testing.T) {
		recorder := httptest.NewRecorder()
		stream := newWatchStreamWriter(recorder, recorder, "job")
		stream.maxEventBytes = 256
		resource := cluster.ObservedResource{Raw: json.RawMessage(`{"data":"` + strings.Repeat("x", 512) + `"}`)}
		if err := stream.write(cluster.WatchEvent{Type: "ADDED", Resource: &resource}); err != errWatchStreamClosed {
			t.Fatal("oversized event did not close the stream")
		}
		events := decodeWatchEvents(t, recorder.Body.Bytes())
		if len(events) != 1 || events[0].Error == nil || events[0].Error.Code != "WATCH_EVENT_TOO_LARGE" || recorder.Body.Len() > stream.maxEventBytes {
			t.Fatalf("unsafe oversized-event response: %s", recorder.Body.String())
		}
	})
	t.Run("connection bytes", func(t *testing.T) {
		recorder := httptest.NewRecorder()
		stream := newWatchStreamWriter(recorder, recorder, "job")
		stream.maxConnectionBytes = 700
		stream.maxEventBytes = 256
		for index := 0; index < 20 && stream.write(cluster.WatchEvent{Type: "BOOKMARK", ResourceVersion: "1"}) == nil; index++ {
		}
		events := decodeWatchEvents(t, recorder.Body.Bytes())
		if recorder.Body.Len() > stream.maxConnectionBytes || len(events) == 0 || events[len(events)-1].Error == nil || events[len(events)-1].Error.Code != "WATCH_CONNECTION_LIMIT" {
			lastError := "none"
			if len(events) != 0 && events[len(events)-1].Error != nil {
				lastError = events[len(events)-1].Error.Code
			}
			t.Fatalf("connection cap was not enforced safely: bytes=%d events=%d lastError=%s", recorder.Body.Len(), len(events), lastError)
		}
	})
	t.Run("event count", func(t *testing.T) {
		recorder := httptest.NewRecorder()
		stream := newWatchStreamWriter(recorder, recorder, "job")
		stream.maxEvents = 3
		for index := 0; index < 3; index++ {
			_ = stream.write(cluster.WatchEvent{Type: "BOOKMARK", ResourceVersion: "1"})
		}
		events := decodeWatchEvents(t, recorder.Body.Bytes())
		if len(events) != 3 || events[2].Error == nil || events[2].Error.Code != "WATCH_EVENT_LIMIT" {
			t.Fatalf("event cap was not enforced safely: %+v", events)
		}
	})
}

func TestWatchJobLimitDisconnectAndRequestCancellation(t *testing.T) {
	server, testServer, client := newTestServer(t, ServerConfig{})
	started := make(chan struct{}, 3)
	stopped := make(chan struct{}, 3)
	server.watch = func(ctx context.Context, _ cluster.WatchRequest, _ func(cluster.WatchEvent) bool) *cluster.Error {
		started <- struct{}{}
		<-ctx.Done()
		stopped <- struct{}{}
		return nil
	}
	type result struct {
		status int
		body   []byte
	}
	results := make(chan result, 2)
	for _, jobID := range []string{"watch-one", "watch-two"} {
		go func() {
			response, body := requestJSON(t, client, testServer.URL+"/v1/cluster/watch", http.MethodPost, []byte(validWatchBody(jobID, "0")), nil)
			results <- result{status: response.StatusCode, body: body}
		}()
	}
	for range 2 {
		select {
		case <-started:
		case <-time.After(5 * time.Second):
			t.Fatal("watch jobs did not start")
		}
	}
	response, _ := requestJSON(t, client, testServer.URL+"/v1/cluster/watch", http.MethodPost, []byte(validWatchBody("watch-three", "0")), nil)
	if response.StatusCode != http.StatusTooManyRequests {
		t.Fatalf("third active watch returned %d", response.StatusCode)
	}
	response, _ = requestJSON(t, client, testServer.URL+"/v1/cluster/watch", http.MethodPost, []byte(validWatchBody("watch-one", "0")), nil)
	if response.StatusCode != http.StatusConflict {
		t.Fatalf("duplicate watch jobId returned %d", response.StatusCode)
	}
	response, _ = requestJSON(t, client, testServer.URL+"/v1/cluster/disconnect", http.MethodPost, []byte(`{"version":1,"operation":"cluster.disconnect"}`), nil)
	if response.StatusCode != http.StatusOK {
		t.Fatal("disconnect failed")
	}
	for range 2 {
		select {
		case result := <-results:
			if result.status != http.StatusOK || len(result.body) != 0 {
				t.Fatalf("disconnected watch returned status=%d bytes=%d", result.status, len(result.body))
			}
		case <-time.After(5 * time.Second):
			t.Fatal("disconnect did not finish watch responses")
		}
	}
	for range 2 {
		<-stopped
	}
	server.mu.Lock()
	if len(server.active) != 0 || server.watchJobs != 0 {
		server.mu.Unlock()
		t.Fatal("disconnect retained active watch state")
	}
	server.mu.Unlock()

	ctx, cancel := context.WithCancel(context.Background())
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, testServer.URL+"/v1/cluster/watch", strings.NewReader(validWatchBody("watch-cancel", "0")))
	if err != nil {
		t.Fatal(err)
	}
	request.Header.Set("Origin", testOrigin)
	request.Header.Set("X-KubeCanvas-Session", testToken)
	request.Header.Set("Content-Type", "application/json")
	response, err = client.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	<-started
	cancel()
	_, _ = io.Copy(io.Discard, response.Body)
	_ = response.Body.Close()
	select {
	case <-stopped:
	case <-time.After(5 * time.Second):
		t.Fatal("request cancellation did not stop the watch")
	}
}

func validWatchBody(jobID, resourceVersion string) string {
	return fmt.Sprintf(`{"version":1,"jobId":%q,"operation":"cluster.watch","kubeconfig":"credential-canary","context":"selected","namespace":"default","resourceVersions":{"v1/configmaps":%q}}`, jobID, resourceVersion)
}

func decodeWatchEvents(t *testing.T, body []byte) []cluster.WatchEvent {
	t.Helper()
	trimmed := strings.TrimSpace(string(body))
	if trimmed == "" {
		return nil
	}
	lines := strings.Split(trimmed, "\n")
	events := make([]cluster.WatchEvent, 0, len(lines))
	for _, line := range lines {
		var event cluster.WatchEvent
		if err := json.Unmarshal([]byte(line), &event); err != nil {
			t.Fatalf("invalid NDJSON event: %v", err)
		}
		events = append(events, event)
	}
	return events
}
