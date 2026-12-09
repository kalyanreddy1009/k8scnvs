// SPDX-License-Identifier: AGPL-3.0-only
package clusterapp

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"k8scnvs.local/helper/internal/cluster"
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

func TestWatchStreamWriterRollingDeadline(t *testing.T) {
	t.Run("blocked write times out", func(t *testing.T) {
		writer := &deadlineTestWriter{block: true}
		stream := newWatchStreamWriter(writer, writer, "job")
		if stream.writeDeadline != 5*time.Second {
			t.Fatalf("default write deadline is %s, want 5s", stream.writeDeadline)
		}
		stream.writeDeadline = 20 * time.Millisecond
		started := time.Now()
		err := stream.write(cluster.WatchEvent{Type: "BOOKMARK", ResourceVersion: "1"})
		if !errors.Is(err, os.ErrDeadlineExceeded) {
			t.Fatalf("blocked write returned %v instead of a deadline error", err)
		}
		if elapsed := time.Since(started); elapsed > time.Second {
			t.Fatalf("blocked write did not unblock promptly: %s", elapsed)
		}
		if len(writer.deadlines) != 2 || writer.deadlines[0].deadline.IsZero() || !writer.deadlines[1].deadline.IsZero() {
			t.Fatalf("write deadline was not scoped to the blocked write: %+v", writer.deadlines)
		}
	})

	t.Run("successful writes roll and clear the deadline", func(t *testing.T) {
		writer := &deadlineTestWriter{}
		stream := newWatchStreamWriter(writer, writer, "job")
		stream.writeDeadline = time.Second
		for range 2 {
			if err := stream.write(cluster.WatchEvent{Type: "BOOKMARK", ResourceVersion: "1"}); err != nil {
				t.Fatalf("successful write failed: %v", err)
			}
		}
		if strings.Count(writer.body.String(), "\n") != 2 {
			t.Fatalf("successful NDJSON writes were lost: %q", writer.body.String())
		}
		if len(writer.deadlines) != 4 {
			t.Fatalf("got %d deadline updates for two writes, want four", len(writer.deadlines))
		}
		for index, observed := range writer.deadlines {
			if index%2 == 1 {
				if !observed.deadline.IsZero() {
					t.Fatalf("deadline survived write %d and could expire an idle stream", index/2)
				}
				continue
			}
			remaining := observed.deadline.Sub(observed.recordedAt)
			if remaining <= 0 || remaining > stream.writeDeadline {
				t.Fatalf("write %d did not get a fresh rolling deadline: %+v", index/2, observed)
			}
		}
	})
}

func TestWatchBlockedFlushErrorAndCleanup(t *testing.T) {
	t.Run("write returns the flush error", func(t *testing.T) {
		writer := &deadlineTestWriter{blockFlush: true}
		stream := newWatchStreamWriter(writer, writer, "job")
		stream.writeDeadline = 20 * time.Millisecond
		err := stream.write(cluster.WatchEvent{Type: "BOOKMARK", ResourceVersion: "1"})
		if !errors.Is(err, os.ErrDeadlineExceeded) {
			t.Fatalf("blocked flush returned %v instead of a deadline error", err)
		}
	})

	t.Run("handler releases the active job", func(t *testing.T) {
		server := &Server{active: make(map[string]context.CancelFunc)}
		watchStarted := make(chan struct{})
		watchStopped := make(chan struct{})
		server.watch = func(ctx context.Context, _ cluster.WatchRequest, emit func(cluster.WatchEvent) bool) *cluster.Error {
			close(watchStarted)
			emit(cluster.WatchEvent{Type: "BOOKMARK", ResourceVersion: "1"})
			<-ctx.Done()
			close(watchStopped)
			return nil
		}
		writer := &deadlineTestWriter{blockFlush: true, deadlineLimit: 20 * time.Millisecond}
		ctx, cancel := context.WithCancel(context.Background())
		defer cancel()
		request := httptest.NewRequest(http.MethodPost, "/v1/cluster/watch", nil).WithContext(ctx)
		done := make(chan struct{})
		go func() {
			server.handleWatch(writer, request, []byte(validWatchBody("watch-flush", "0")))
			close(done)
		}()
		select {
		case <-watchStarted:
		case <-time.After(time.Second):
			t.Fatal("watch did not start")
		}
		select {
		case <-done:
		case <-time.After(250 * time.Millisecond):
			cancel()
			<-done
			t.Fatal("blocked flush error was discarded and retained the handler")
		}
		select {
		case <-watchStopped:
		case <-time.After(time.Second):
			t.Fatal("flush failure did not cancel the watch")
		}
		server.mu.Lock()
		active := len(server.active)
		watchJobs := server.watchJobs
		server.mu.Unlock()
		if active != 0 || watchJobs != 0 || writer.flushCalls != 1 {
			t.Fatalf("flush failure retained state: active=%d watchJobs=%d flushes=%d", active, watchJobs, writer.flushCalls)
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
	request.Header.Set("X-K8scnvs-Session", testToken)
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

type observedWriteDeadline struct {
	deadline   time.Time
	recordedAt time.Time
}

type deadlineTestWriter struct {
	header        http.Header
	body          bytes.Buffer
	block         bool
	blockFlush    bool
	deadlineLimit time.Duration
	deadlines     []observedWriteDeadline
	flushCalls    int
}

func (writer *deadlineTestWriter) Header() http.Header {
	if writer.header == nil {
		writer.header = make(http.Header)
	}
	return writer.header
}

func (writer *deadlineTestWriter) WriteHeader(int) {}

func (writer *deadlineTestWriter) Flush() {
	_ = writer.FlushError()
}

func (writer *deadlineTestWriter) FlushError() error {
	if !writer.blockFlush || writer.body.Len() == 0 {
		return nil
	}
	writer.flushCalls++
	if len(writer.deadlines) == 0 || writer.deadlines[len(writer.deadlines)-1].deadline.IsZero() {
		return errors.New("blocking flush started without a deadline")
	}
	timer := time.NewTimer(time.Until(writer.deadlines[len(writer.deadlines)-1].deadline))
	defer timer.Stop()
	<-timer.C
	return os.ErrDeadlineExceeded
}

func (writer *deadlineTestWriter) SetWriteDeadline(deadline time.Time) error {
	recordedAt := time.Now()
	if writer.deadlineLimit > 0 && !deadline.IsZero() {
		deadline = recordedAt.Add(writer.deadlineLimit)
	}
	writer.deadlines = append(writer.deadlines, observedWriteDeadline{deadline: deadline, recordedAt: recordedAt})
	return nil
}

func (writer *deadlineTestWriter) Write(body []byte) (int, error) {
	if !writer.block {
		return writer.body.Write(body)
	}
	if len(writer.deadlines) == 0 || writer.deadlines[len(writer.deadlines)-1].deadline.IsZero() {
		return 0, errors.New("blocking write started without a deadline")
	}
	timer := time.NewTimer(time.Until(writer.deadlines[len(writer.deadlines)-1].deadline))
	defer timer.Stop()
	<-timer.C
	return 0, os.ErrDeadlineExceeded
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
