// SPDX-License-Identifier: AGPL-3.0-only
package clusterapp

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"k8s.io/client-go/tools/clientcmd"
	clientcmdapi "k8s.io/client-go/tools/clientcmd/api"
	"k8scnvs.local/helper/internal/cluster"
)

const (
	testOrigin = "https://app.example"
	testToken  = "cluster-test-session-token-that-is-long-enough"
)

func TestHealthAuthenticationAndRouteBoundary(t *testing.T) {
	_, testServer, client := newTestServer(t, ServerConfig{})
	response, body := requestJSON(t, client, testServer.URL+"/v1/health", http.MethodPost, []byte(`{"version":1}`), nil)
	if response.StatusCode != http.StatusOK || !strings.Contains(string(body), `"status":"ok"`) {
		t.Fatalf("health returned %d", response.StatusCode)
	}
	for _, test := range []struct {
		name        string
		method      string
		path        string
		host        string
		origin      string
		token       string
		contentType string
	}{
		{name: "DNS rebinding", method: http.MethodPost, path: "/v1/health", host: "localhost", origin: testOrigin, token: testToken, contentType: "application/json"},
		{name: "wrong loopback port", method: http.MethodPost, path: "/v1/health", host: "127.0.0.1:1", origin: testOrigin, token: testToken, contentType: "application/json"},
		{name: "wrong origin", method: http.MethodPost, path: "/v1/health", origin: "https://evil.example", token: testToken, contentType: "application/json"},
		{name: "null origin", method: http.MethodPost, path: "/v1/health", origin: "null", token: testToken, contentType: "application/json"},
		{name: "missing token", method: http.MethodPost, path: "/v1/health", origin: testOrigin, contentType: "application/json"},
		{name: "wrong token", method: http.MethodPost, path: "/v1/health", origin: testOrigin, token: "wrong", contentType: "application/json"},
		{name: "content parameters", method: http.MethodPost, path: "/v1/health", origin: testOrigin, token: testToken, contentType: "application/json; charset=utf-8"},
		{name: "GET", method: http.MethodGet, path: "/v1/health", origin: testOrigin, token: testToken, contentType: "application/json"},
		{name: "M5 render route absent", method: http.MethodPost, path: "/v1/render/helm", origin: testOrigin, token: testToken, contentType: "application/json"},
		{name: "exec route absent", method: http.MethodPost, path: "/v1/exec", origin: testOrigin, token: testToken, contentType: "application/json"},
		{name: "filesystem route absent", method: http.MethodPost, path: "/v1/files", origin: testOrigin, token: testToken, contentType: "application/json"},
		{name: "proxy route absent", method: http.MethodPost, path: "/v1/proxy", origin: testOrigin, token: testToken, contentType: "application/json"},
	} {
		t.Run(test.name, func(t *testing.T) {
			response, _ := requestJSON(t, client, testServer.URL+test.path, test.method, []byte(`{"version":1}`), func(request *http.Request) {
				if test.host != "" {
					request.Host = test.host
				}
				request.Header.Set("Origin", test.origin)
				request.Header.Set("X-K8scnvs-Session", test.token)
				request.Header.Set("Content-Type", test.contentType)
			})
			if response.StatusCode < 400 {
				t.Fatalf("hostile request succeeded with %d", response.StatusCode)
			}
			if test.origin != testOrigin && response.Header.Get("Access-Control-Allow-Origin") != "" {
				t.Fatal("hostile origin was reflected")
			}
		})
	}
}

func TestExactSafePreflight(t *testing.T) {
	_, testServer, client := newTestServer(t, ServerConfig{})
	for _, route := range []string{"/v1/health", "/v1/cluster/contexts", "/v1/cluster/exec/prepare", "/v1/cluster/snapshot", "/v1/cluster/watch", "/v1/cluster/disconnect", "/v1/telemetry/providers", "/v1/telemetry/query"} {
		response, body := preflight(t, client, testServer.URL+route, nil)
		if response.StatusCode != http.StatusNoContent || len(body) != 0 || response.Header.Get("Access-Control-Allow-Origin") != testOrigin || response.Header.Get("Access-Control-Allow-Methods") != "POST" || response.Header.Get("Access-Control-Allow-Headers") != "Content-Type, X-K8scnvs-Session" {
			t.Fatalf("unsafe preflight for %s: status=%d headers=%v", route, response.StatusCode, response.Header)
		}
	}
	for _, mutate := range []func(*http.Request){
		func(request *http.Request) { request.Header.Set("Access-Control-Request-Method", "GET") },
		func(request *http.Request) { request.Header.Set("Access-Control-Request-Headers", "content-type") },
		func(request *http.Request) {
			request.Header.Set("Access-Control-Request-Headers", "content-type, x-k8scnvs-session, authorization")
		},
		func(request *http.Request) { request.Host = "localhost" },
		func(request *http.Request) { request.Header.Set("Origin", "https://evil.example") },
	} {
		response, _ := preflight(t, client, testServer.URL+"/v1/health", mutate)
		if response.StatusCode < 400 || response.Header.Get("Access-Control-Allow-Origin") != "" {
			t.Fatal("hostile preflight was accepted")
		}
	}
}

func TestStrictJSONOperationsAndRequestCap(t *testing.T) {
	_, testServer, client := newTestServer(t, ServerConfig{})
	for _, test := range []struct {
		path string
		body string
	}{
		{path: "/v1/health", body: `{}`},
		{path: "/v1/health", body: `{"version":1,"unknown":true}`},
		{path: "/v1/health", body: `{} {}`},
		{path: "/v1/cluster/contexts", body: `{"version":1,"operation":"cluster.snapshot","kubeconfig":""}`},
		{path: "/v1/cluster/contexts", body: `{"version":1,"operation":"cluster.contexts","kubeconfig":"","unknown":true}`},
		{path: "/v1/cluster/snapshot", body: `{"version":1,"jobId":"job","operation":"cluster.snapshot","kubeconfig":"","context":""}`},
		{path: "/v1/cluster/snapshot", body: `{"version":1,"jobId":"bad id","operation":"cluster.snapshot","kubeconfig":"x","context":"x"}`},
		{path: "/v1/cluster/disconnect", body: `{"version":1,"operation":"cluster.contexts"}`},
	} {
		response, _ := requestJSON(t, client, testServer.URL+test.path, http.MethodPost, []byte(test.body), nil)
		if response.StatusCode != http.StatusBadRequest {
			t.Fatalf("invalid request to %s returned %d", test.path, response.StatusCode)
		}
	}
	response, body := requestJSON(t, client, testServer.URL+"/v1/cluster/contexts", http.MethodPost, bytes.Repeat([]byte("x"), maxRequestBytes+1), nil)
	if response.StatusCode != http.StatusBadRequest || !strings.Contains(string(body), "REQUEST_TOO_LARGE") {
		t.Fatalf("1 MiB request cap not enforced: %d", response.StatusCode)
	}
}

func TestContextsResponseContract(t *testing.T) {
	_, testServer, client := newTestServer(t, ServerConfig{})
	config := clientcmdapi.NewConfig()
	config.Clusters["cluster"] = &clientcmdapi.Cluster{Server: "https://127.0.0.1:6443", CertificateAuthorityData: []byte("inline")}
	config.AuthInfos["user"] = &clientcmdapi.AuthInfo{Token: "inline"}
	config.Contexts["selected"] = &clientcmdapi.Context{Cluster: "cluster", AuthInfo: "user", Namespace: "default"}
	raw, err := clientcmd.Write(*config)
	if err != nil {
		t.Fatal(err)
	}
	body, _ := json.Marshal(map[string]any{"version": 1, "operation": "cluster.contexts", "kubeconfig": string(raw)})
	response, responseBody := requestJSON(t, client, testServer.URL+"/v1/cluster/contexts", http.MethodPost, body, nil)
	if response.StatusCode != http.StatusOK {
		t.Fatalf("contexts returned %d: %s", response.StatusCode, responseBody)
	}
	var result struct {
		Contexts []cluster.Context `json:"contexts"`
	}
	if err := json.Unmarshal(responseBody, &result); err != nil {
		t.Fatal(err)
	}
	if len(result.Contexts) != 1 || result.Contexts[0].Name != "selected" || result.Contexts[0].Cluster != "cluster" || result.Contexts[0].Namespace != "default" {
		t.Fatalf("invalid contexts response: %+v", result)
	}
}

func TestSnapshotAndStableErrorContracts(t *testing.T) {
	server, testServer, client := newTestServer(t, ServerConfig{})
	server.collect = func(_ context.Context, kubeconfig, contextName, namespace string) (*cluster.Result, *cluster.Error) {
		if kubeconfig != "virtual-only" || contextName != "selected" || namespace != "default" {
			return nil, &cluster.Error{Code: "INVALID_REQUEST", Message: "collector arguments invalid"}
		}
		return &cluster.Result{Resources: []cluster.ObservedResource{{
			ID: "core/ConfigMap/default/demo", APIVersion: "v1", Kind: "ConfigMap", Name: "demo", Namespace: "default", UID: "uid", ResourceVersion: "7", Generation: 2,
			ObservedAt: "now", Source: "cluster", Context: "selected", Raw: json.RawMessage(`{"apiVersion":"v1","kind":"ConfigMap","metadata":{"name":"demo"},"data":{"visible":"yes"}}`),
		}}, Warnings: []cluster.Warning{}, Provenance: cluster.Provenance{Context: "selected", ServerVersion: "v1.37.0", ObservedAt: "now", CollectionStartedAt: "before", CollectionCompletedAt: "after"}}, nil
	}
	response, body := requestJSON(t, client, testServer.URL+"/v1/cluster/snapshot", http.MethodPost, []byte(`{"version":1,"jobId":"job-1","operation":"cluster.snapshot","kubeconfig":"virtual-only","context":"selected","namespace":"default"}`), nil)
	if response.StatusCode != http.StatusOK {
		t.Fatalf("snapshot returned %d: %s", response.StatusCode, body)
	}
	var success map[string]json.RawMessage
	if err := json.Unmarshal(body, &success); err != nil {
		t.Fatal(err)
	}
	if string(success["jobId"]) != `"job-1"` || string(success["status"]) != `"complete"` || !bytes.Contains(success["resources"], []byte("actual")) && !bytes.Contains(success["resources"], []byte("visible")) || string(success["warnings"]) != "[]" {
		t.Fatalf("snapshot response does not match the API contract: %s", body)
	}

	server.collect = func(context.Context, string, string, string) (*cluster.Result, *cluster.Error) {
		return nil, &cluster.Error{Code: "CLUSTER_UNAVAILABLE", Message: "cluster is unavailable", Retryable: true}
	}
	response, body = requestJSON(t, client, testServer.URL+"/v1/cluster/snapshot", http.MethodPost, []byte(`{"version":1,"jobId":"job-2","operation":"cluster.snapshot","kubeconfig":"not-returned","context":"selected"}`), nil)
	var failure struct {
		JobID  string        `json:"jobId"`
		Status string        `json:"status"`
		Error  cluster.Error `json:"error"`
	}
	if err := json.Unmarshal(body, &failure); err != nil {
		t.Fatal(err)
	}
	if response.StatusCode == http.StatusOK || failure.JobID != "job-2" || failure.Status != "failed" || failure.Error.Code != "CLUSTER_UNAVAILABLE" || !failure.Error.Retryable || bytes.Contains(body, []byte("not-returned")) {
		t.Fatalf("unstable or leaking error response: %s", body)
	}
	server.mu.Lock()
	snapshotJobs := server.snapshotJobs
	server.mu.Unlock()
	if snapshotJobs != 0 {
		t.Fatalf("snapshot success/error cleanup retained %d active jobs", snapshotJobs)
	}
}

func TestSnapshotJobLimitAndCleanup(t *testing.T) {
	server, testServer, client := newTestServer(t, ServerConfig{})
	started := make(chan struct{}, 2)
	release := make(chan struct{})
	var releaseOnce sync.Once
	releaseAll := func() { releaseOnce.Do(func() { close(release) }) }
	defer releaseAll()
	server.collect = func(ctx context.Context, _, contextName, _ string) (*cluster.Result, *cluster.Error) {
		if contextName != "busy" {
			return &cluster.Result{}, nil
		}
		started <- struct{}{}
		select {
		case <-release:
			return &cluster.Result{}, nil
		case <-ctx.Done():
			return nil, &cluster.Error{Code: "DISCONNECTED", Message: "cluster session disconnected", Retryable: true}
		}
	}
	body := func(jobID, contextName string) []byte {
		return []byte(fmt.Sprintf(`{"version":1,"jobId":%q,"operation":"cluster.snapshot","kubeconfig":"credential-canary","context":%q}`, jobID, contextName))
	}
	type result struct {
		status int
		body   []byte
	}
	results := make(chan result, 2)
	for _, jobID := range []string{"snapshot-one", "snapshot-two"} {
		go func() {
			response, responseBody := requestJSON(t, client, testServer.URL+"/v1/cluster/snapshot", http.MethodPost, body(jobID, "busy"), nil)
			results <- result{status: response.StatusCode, body: responseBody}
		}()
	}
	for range 2 {
		select {
		case <-started:
		case <-time.After(5 * time.Second):
			t.Fatal("snapshot jobs did not start")
		}
	}

	conflict, _ := requestJSON(t, client, testServer.URL+"/v1/cluster/snapshot", http.MethodPost, body("snapshot-one", "ready"), nil)
	limited, limitedBody := requestJSON(t, client, testServer.URL+"/v1/cluster/snapshot", http.MethodPost, body("snapshot-three", "ready"), nil)
	releaseAll()
	for range 2 {
		select {
		case result := <-results:
			if result.status != http.StatusOK {
				t.Fatalf("active snapshot returned %d: %s", result.status, result.body)
			}
		case <-time.After(5 * time.Second):
			t.Fatal("active snapshots did not finish")
		}
	}
	if conflict.StatusCode != http.StatusConflict {
		t.Fatalf("same-job snapshot returned %d instead of 409", conflict.StatusCode)
	}
	if limited.StatusCode != http.StatusTooManyRequests || !strings.Contains(string(limitedBody), `"code":"SNAPSHOT_LIMIT"`) {
		t.Fatalf("third distinct snapshot was not bounded: status=%d body=%s", limited.StatusCode, limitedBody)
	}

	for _, jobID := range []string{"snapshot-three", "snapshot-four"} {
		response, responseBody := requestJSON(t, client, testServer.URL+"/v1/cluster/snapshot", http.MethodPost, body(jobID, "ready"), nil)
		if response.StatusCode != http.StatusOK {
			t.Fatalf("snapshot slots were not released: %s returned %d: %s", jobID, response.StatusCode, responseBody)
		}
	}
}

func TestResponseCapReturnsStableError(t *testing.T) {
	server, testServer, client := newTestServer(t, ServerConfig{})
	server.collect = func(context.Context, string, string, string) (*cluster.Result, *cluster.Error) {
		raw := append([]byte(`{"data":"`), bytes.Repeat([]byte("x"), maxResponseBytes)...)
		raw = append(raw, []byte(`"}`)...)
		return &cluster.Result{Resources: []cluster.ObservedResource{{Raw: raw}}, Warnings: []cluster.Warning{}}, nil
	}
	response, body := requestJSON(t, client, testServer.URL+"/v1/cluster/snapshot", http.MethodPost, []byte(`{"version":1,"jobId":"job","operation":"cluster.snapshot","kubeconfig":"virtual","context":"selected"}`), nil)
	if response.StatusCode != http.StatusInternalServerError || !strings.Contains(string(body), "RESPONSE_TOO_LARGE") || len(body) > 4096 {
		t.Fatalf("8 MiB response cap failed: status=%d responseBytes=%d", response.StatusCode, len(body))
	}
}

func TestDisconnectCancelsAndCleansActiveCollection(t *testing.T) {
	server, testServer, client := newTestServer(t, ServerConfig{})
	started := make(chan struct{})
	server.collect = func(ctx context.Context, _, _, _ string) (*cluster.Result, *cluster.Error) {
		close(started)
		<-ctx.Done()
		return nil, &cluster.Error{Code: "DISCONNECTED", Message: "cluster session disconnected", Retryable: true}
	}
	done := make(chan struct{})
	go func() {
		defer close(done)
		response, _ := requestJSON(t, client, testServer.URL+"/v1/cluster/snapshot", http.MethodPost, []byte(`{"version":1,"jobId":"active","operation":"cluster.snapshot","kubeconfig":"virtual","context":"selected"}`), nil)
		if response.StatusCode != 499 {
			t.Errorf("disconnected snapshot returned %d", response.StatusCode)
		}
	}()
	<-started
	response, body := requestJSON(t, client, testServer.URL+"/v1/cluster/disconnect", http.MethodPost, []byte(`{"version":1,"operation":"cluster.disconnect"}`), nil)
	if response.StatusCode != http.StatusOK || !strings.Contains(string(body), `"status":"disconnected"`) {
		t.Fatalf("disconnect returned %d: %s", response.StatusCode, body)
	}
	<-done
	server.mu.Lock()
	active := len(server.active)
	snapshotJobs := server.snapshotJobs
	server.mu.Unlock()
	if active != 0 || snapshotJobs != 0 {
		t.Fatalf("disconnect retained connection state: active=%d snapshots=%d", active, snapshotJobs)
	}
	response, _ = requestJSON(t, client, testServer.URL+"/v1/cluster/disconnect", http.MethodPost, []byte(`{"version":1,"operation":"cluster.disconnect"}`), nil)
	if response.StatusCode != http.StatusOK {
		t.Fatal("idempotent disconnect failed")
	}
}

func newTestServer(t *testing.T, config ServerConfig) (*Server, *httptest.Server, *http.Client) {
	t.Helper()
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	config.Origin = testOrigin
	config.SessionToken = testToken
	config.Port = listener.Addr().(*net.TCPAddr).Port
	server, err := NewServer(config)
	if err != nil {
		_ = listener.Close()
		t.Fatal(err)
	}
	testServer := &httptest.Server{Listener: listener, Config: &http.Server{Handler: server}}
	testServer.Start()
	t.Cleanup(testServer.Close)
	return server, testServer, testServer.Client()
}

func requestJSON(t *testing.T, client *http.Client, url, method string, body []byte, mutate func(*http.Request)) (*http.Response, []byte) {
	t.Helper()
	request, err := http.NewRequest(method, url, bytes.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	request.Header.Set("Origin", testOrigin)
	request.Header.Set("X-K8scnvs-Session", testToken)
	request.Header.Set("Content-Type", "application/json")
	if mutate != nil {
		mutate(request)
	}
	response, err := client.Do(request)
	if err != nil {
		if !errors.Is(err, context.Canceled) {
			t.Logf("request transport error: %v", err)
		}
		t.Fatal(err)
	}
	responseBody, err := io.ReadAll(response.Body)
	_ = response.Body.Close()
	if err != nil {
		t.Fatal(err)
	}
	return response, responseBody
}

func preflight(t *testing.T, client *http.Client, target string, mutate func(*http.Request)) (*http.Response, []byte) {
	t.Helper()
	request, err := http.NewRequest(http.MethodOptions, target, nil)
	if err != nil {
		t.Fatal(err)
	}
	request.Header.Set("Origin", testOrigin)
	request.Header.Set("Access-Control-Request-Method", "POST")
	request.Header.Set("Access-Control-Request-Headers", "content-type, x-k8scnvs-session")
	if mutate != nil {
		mutate(request)
	}
	response, err := client.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	body, err := io.ReadAll(response.Body)
	_ = response.Body.Close()
	if err != nil {
		t.Fatal(err)
	}
	return response, body
}
