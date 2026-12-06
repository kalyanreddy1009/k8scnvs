package app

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
	"sync/atomic"
	"testing"
	"time"
)

const (
	testOrigin = "https://app.example"
	testToken  = "test-session-token-that-is-long-enough-42"
)

func TestLoopbackHealthAndAuthenticationBoundary(t *testing.T) {
	server, testServer, client := newTestServer(t, ServerConfig{})
	_ = server
	response, body := requestJSON(t, client, testServer.URL+"/v1/health", http.MethodPost, []byte(`{"version":1}`), nil)
	if response.StatusCode != http.StatusOK || !strings.Contains(string(body), `"status":"ok"`) {
		t.Fatalf("health failed: status=%d", response.StatusCode)
	}
	if response.Header.Get("Access-Control-Allow-Origin") != testOrigin {
		t.Fatalf("exact same-origin CORS header missing: %+v", response.Header)
	}

	tests := []struct {
		name        string
		method      string
		path        string
		host        string
		origin      string
		token       string
		contentType string
	}{
		{name: "host name rebinding", path: "/v1/health", method: http.MethodPost, host: "localhost", origin: testOrigin, token: testToken, contentType: "application/json"},
		{name: "host without port", path: "/v1/health", method: http.MethodPost, host: "127.0.0.1", origin: testOrigin, token: testToken, contentType: "application/json"},
		{name: "wrong host port", path: "/v1/health", method: http.MethodPost, host: "127.0.0.1:1", origin: testOrigin, token: testToken, contentType: "application/json"},
		{name: "missing origin", path: "/v1/health", method: http.MethodPost, origin: "", token: testToken, contentType: "application/json"},
		{name: "null origin", path: "/v1/health", method: http.MethodPost, origin: "null", token: testToken, contentType: "application/json"},
		{name: "wildcard origin", path: "/v1/health", method: http.MethodPost, origin: "*", token: testToken, contentType: "application/json"},
		{name: "other origin", path: "/v1/health", method: http.MethodPost, origin: "https://evil.example", token: testToken, contentType: "application/json"},
		{name: "missing token", path: "/v1/health", method: http.MethodPost, origin: testOrigin, contentType: "application/json"},
		{name: "wrong token", path: "/v1/health", method: http.MethodPost, origin: testOrigin, token: "wrong", contentType: "application/json"},
		{name: "missing content type", path: "/v1/health", method: http.MethodPost, origin: testOrigin, token: testToken},
		{name: "content type parameters", path: "/v1/health", method: http.MethodPost, origin: testOrigin, token: testToken, contentType: "application/json; charset=utf-8"},
		{name: "preflight", path: "/v1/health", method: http.MethodOptions, origin: testOrigin, token: testToken, contentType: "application/json"},
		{name: "get", path: "/v1/health", method: http.MethodGet, origin: testOrigin, token: testToken, contentType: "application/json"},
		{name: "generic exec route", path: "/v1/exec", method: http.MethodPost, origin: testOrigin, token: testToken, contentType: "application/json"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			response, _ := requestJSON(t, client, testServer.URL+test.path, test.method, []byte(`{"version":1}`), func(request *http.Request) {
				request.Host = test.host
				if test.host == "" {
					request.Host = ""
				}
				request.Header.Set("Origin", test.origin)
				request.Header.Set("X-KubeCanvas-Session", test.token)
				request.Header.Set("Content-Type", test.contentType)
			})
			if response.StatusCode < 400 {
				t.Fatalf("hostile request succeeded with %d", response.StatusCode)
			}
			if test.origin != testOrigin && response.Header.Get("Access-Control-Allow-Origin") != "" {
				t.Fatal("hostile origin was reflected in CORS")
			}
		})
	}
}

func TestHealthVersionContract(t *testing.T) {
	_, testServer, client := newTestServer(t, ServerConfig{})
	for _, body := range []string{
		`{}`,
		`{"version":0}`,
		`{"version":2}`,
		`{"version":"1"}`,
		`{"version":1,"unknown":true}`,
	} {
		response, _ := requestJSON(t, client, testServer.URL+"/v1/health", http.MethodPost, []byte(body), nil)
		if response.StatusCode != http.StatusBadRequest {
			t.Errorf("health body %s returned %d, want 400", body, response.StatusCode)
		}
	}
	response, _ := requestJSON(t, client, testServer.URL+"/v1/health", http.MethodPost, []byte(`{"version":1}`), nil)
	if response.StatusCode != http.StatusOK {
		t.Fatalf("versioned health request returned %d", response.StatusCode)
	}
}

func TestStrictJSONAndRequestCap(t *testing.T) {
	_, testServer, client := newTestServer(t, ServerConfig{})
	for _, body := range []string{
		`{"unknown":1}`,
		`{} {}`,
		``,
		`{"version":1,"jobId":"job","operation":"helm.render","files":[],"helm":{"root":"chart","releaseName":"release","namespace":"default","kubeVersion":"","apiVersions":[],"valuesFiles":[],"exec":"--kubeconfig"}}`,
	} {
		path := "/v1/health"
		if strings.Contains(body, "helm.render") {
			path = "/v1/render/helm"
		}
		response, _ := requestJSON(t, client, testServer.URL+path, http.MethodPost, []byte(body), nil)
		if response.StatusCode != http.StatusBadRequest {
			t.Fatalf("invalid strict JSON request returned %d", response.StatusCode)
		}
	}
	response, body := requestJSON(t, client, testServer.URL+"/v1/health", http.MethodPost, bytes.Repeat([]byte("x"), maxRequestBytes+1), nil)
	if response.StatusCode != http.StatusBadRequest || !strings.Contains(string(body), "REQUEST_TOO_LARGE") {
		t.Fatalf("oversized request was not capped: status=%d", response.StatusCode)
	}
}

func TestRenderHTTPContractAndStableError(t *testing.T) {
	_, testServer, client := newTestServer(t, ServerConfig{})
	req := fixtureEnvelope(t, "testdata/helm-values", helmRenderOperation, "chart")
	req.JobID = "http-render"
	req.Helm.ValuesFiles = []string{"values-one.yaml", "values-two.yaml"}
	body, _ := json.Marshal(req)
	response, responseBody := requestJSON(t, client, testServer.URL+"/v1/render/helm", http.MethodPost, body, nil)
	if response.StatusCode != http.StatusOK {
		t.Fatalf("HTTP render failed with %d", response.StatusCode)
	}
	var success successResponse
	if err := json.Unmarshal(responseBody, &success); err != nil {
		t.Fatal(err)
	}
	if success.JobID != req.JobID || success.Status != "complete" || !success.Provenance.Rendered || len(success.Documents) != 2 {
		t.Fatalf("invalid render envelope: %+v", success)
	}
	if !strings.Contains(success.Documents[1].Source, "replicas: 3") {
		t.Fatal("ordered values were not applied through HTTP render")
	}

	const canary = "HTTP-SECRET-CANARY-4b5d"
	bad := helmRequest([]VirtualFile{
		{Path: "chart/Chart.yaml", Source: "apiVersion: v2\nname: demo\nversion: 0.1.0\n"},
		{Path: "chart/templates/bad.yaml", Source: "apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: {{ fail \"" + canary + "\" }}\n"},
	})
	bad.JobID = "http-error"
	body, _ = json.Marshal(bad)
	response, responseBody = requestJSON(t, client, testServer.URL+"/v1/render/helm", http.MethodPost, body, nil)
	if response.StatusCode == http.StatusOK || bytes.Contains(responseBody, []byte(canary)) || bytes.Contains(responseBody, []byte("error calling fail")) {
		t.Fatalf("raw SDK/Secret data escaped through HTTP with status %d", response.StatusCode)
	}
	var failure errorResponse
	if err := json.Unmarshal(responseBody, &failure); err != nil {
		t.Fatal(err)
	}
	if failure.Status != "failed" || failure.Error.Code != "TEMPLATE_RENDER_FAILED" || failure.JobID != bad.JobID {
		t.Fatalf("unexpected stable failure envelope: %+v", failure)
	}
}

func TestJobDeadline(t *testing.T) {
	server, testServer, client := newTestServer(t, ServerConfig{JobDeadline: 30 * time.Millisecond})
	started := make(chan struct{}, 1)
	server.renderFunc = func(ctx context.Context, _ Envelope) (*RenderSuccess, *Error) {
		started <- struct{}{}
		<-ctx.Done()
		return nil, contextError(ctx)
	}
	response, body := requestJSON(t, client, testServer.URL+"/v1/render/helm", http.MethodPost, marshalEnvelope(t, validEnvelope()), nil)
	if response.StatusCode != http.StatusGatewayTimeout || !strings.Contains(string(body), "DEADLINE_EXCEEDED") {
		t.Fatalf("deadline response was status=%d", response.StatusCode)
	}
	<-started
}

func TestDisconnectCancelsJob(t *testing.T) {
	server, testServer, client := newTestServer(t, ServerConfig{JobDeadline: time.Second})
	started := make(chan struct{})
	finished := make(chan struct{})
	server.renderFunc = func(ctx context.Context, _ Envelope) (*RenderSuccess, *Error) {
		close(started)
		<-ctx.Done()
		close(finished)
		return nil, contextError(ctx)
	}
	ctx, cancel := context.WithCancel(context.Background())
	request, _ := http.NewRequestWithContext(ctx, http.MethodPost, testServer.URL+"/v1/render/helm", bytes.NewReader(marshalEnvelope(t, validEnvelope())))
	setAuthorizedHeaders(request)
	done := make(chan error, 1)
	go func() {
		response, err := client.Do(request)
		if err == nil {
			_ = response.Body.Close()
			err = errors.New("disconnected render unexpectedly returned a response")
		}
		done <- err
	}()
	<-started
	cancel()
	<-finished
	<-done
	waitForJobState(t, server, "job-1", "cancelled")
}

func TestCancelOneJobDoesNotCancelAnother(t *testing.T) {
	server, testServer, client := newTestServer(t, ServerConfig{JobDeadline: time.Second})
	started := make(chan string, 2)
	release := make(chan struct{})
	server.renderFunc = func(ctx context.Context, req Envelope) (*RenderSuccess, *Error) {
		started <- req.JobID
		select {
		case <-release:
			return &RenderSuccess{Documents: []Document{}, Warnings: []Warning{}, Provenance: Provenance{Tool: "helm", Version: helmSDKVersion, Rendered: true}}, nil
		case <-ctx.Done():
			return nil, contextError(ctx)
		}
	}
	first := validEnvelope()
	second := validEnvelope()
	second.JobID = "job-2"
	firstDone := asyncRender(t, client, testServer.URL, first)
	secondDone := asyncRender(t, client, testServer.URL, second)
	<-started
	<-started

	cancelBody := []byte(`{"version":1,"jobId":"job-1","operation":"job.cancel"}`)
	response, body := requestJSON(t, client, testServer.URL+"/v1/jobs/cancel", http.MethodPost, cancelBody, nil)
	if response.StatusCode != 499 || !strings.Contains(string(body), "JOB_CANCELLED") {
		t.Fatalf("explicit cancellation returned %d", response.StatusCode)
	}
	firstResult := <-firstDone
	if firstResult.response.StatusCode != 499 {
		t.Fatalf("cancelled render returned %d", firstResult.response.StatusCode)
	}
	statusBody := []byte(`{"version":1,"jobId":"job-2","operation":"job.status"}`)
	response, body = requestJSON(t, client, testServer.URL+"/v1/jobs/status", http.MethodPost, statusBody, nil)
	if response.StatusCode != http.StatusOK || !strings.Contains(string(body), `"status":"running"`) {
		t.Fatalf("second job was cancelled by first job: %d", response.StatusCode)
	}
	close(release)
	secondResult := <-secondDone
	if secondResult.response.StatusCode != http.StatusOK {
		t.Fatalf("uncancelled job failed with %d", secondResult.response.StatusCode)
	}
}

func TestJobQueueBoundAndCompletedStatus(t *testing.T) {
	server, testServer, client := newTestServer(t, ServerConfig{JobDeadline: time.Second})
	var running atomic.Int32
	var maximum atomic.Int32
	started := make(chan struct{}, 10)
	release := make(chan struct{})
	server.renderFunc = func(ctx context.Context, req Envelope) (*RenderSuccess, *Error) {
		current := running.Add(1)
		for {
			old := maximum.Load()
			if current <= old || maximum.CompareAndSwap(old, current) {
				break
			}
		}
		started <- struct{}{}
		select {
		case <-release:
		case <-ctx.Done():
			running.Add(-1)
			return nil, contextError(ctx)
		}
		running.Add(-1)
		return &RenderSuccess{Documents: []Document{}, Warnings: []Warning{}, Provenance: Provenance{Tool: "helm", Version: helmSDKVersion, Rendered: true}}, nil
	}
	results := make([]chan renderHTTPResult, 10)
	for index := range results {
		req := validEnvelope()
		req.JobID = fmt.Sprintf("queued-%02d", index)
		results[index] = asyncRender(t, client, testServer.URL, req)
	}
	<-started
	<-started
	waitForPending(t, server, 10)
	excess := validEnvelope()
	excess.JobID = "queue-overflow"
	response, body := requestJSON(t, client, testServer.URL+"/v1/render/helm", http.MethodPost, marshalEnvelope(t, excess), nil)
	if response.StatusCode != http.StatusTooManyRequests || !strings.Contains(string(body), "QUEUE_FULL") {
		t.Fatalf("eleventh job was not rejected: %d", response.StatusCode)
	}
	close(release)
	for _, result := range results {
		if got := (<-result).response.StatusCode; got != http.StatusOK {
			t.Fatalf("queued render failed with %d", got)
		}
	}
	if maximum.Load() > 2 {
		t.Fatalf("more than two jobs ran concurrently: %d", maximum.Load())
	}
	statusBody := []byte(`{"version":1,"jobId":"queued-00","operation":"job.status"}`)
	response, body = requestJSON(t, client, testServer.URL+"/v1/jobs/status", http.MethodPost, statusBody, nil)
	if response.StatusCode != http.StatusOK || !strings.Contains(string(body), `"status":"complete"`) {
		t.Fatalf("completed status unavailable: %d", response.StatusCode)
	}
}

func TestConcurrentRenderInputIsolation(t *testing.T) {
	_, testServer, client := newTestServer(t, ServerConfig{})
	const jobs = 4
	results := make([]chan renderHTTPResult, jobs)
	for index := 0; index < jobs; index++ {
		jobID := fmt.Sprintf("isolated-%d", index)
		req := helmRequest([]VirtualFile{
			{Path: "chart/Chart.yaml", Source: "apiVersion: v2\nname: demo\nversion: 0.1.0\n"},
			{Path: "chart/templates/configmap.yaml", Source: "apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: isolated\ndata:\n  job: " + jobID + "\n"},
		})
		req.JobID = jobID
		results[index] = asyncRender(t, client, testServer.URL, req)
	}
	for index, resultChannel := range results {
		result := <-resultChannel
		if result.response.StatusCode != http.StatusOK {
			t.Fatalf("concurrent render %d failed with %d", index, result.response.StatusCode)
		}
		expected := fmt.Sprintf("job: isolated-%d", index)
		if !bytes.Contains(result.body, []byte(expected)) {
			t.Fatalf("job %d received another job's input", index)
		}
		for other := 0; other < jobs; other++ {
			if other != index && bytes.Contains(result.body, []byte(fmt.Sprintf("job: isolated-%d", other))) {
				t.Fatalf("job %d leaked input from job %d", index, other)
			}
		}
	}
}

type renderHTTPResult struct {
	response *http.Response
	body     []byte
}

func asyncRender(t *testing.T, client *http.Client, baseURL string, req Envelope) chan renderHTTPResult {
	t.Helper()
	result := make(chan renderHTTPResult, 1)
	body := marshalEnvelope(t, req)
	go func() {
		response, responseBody := requestJSON(t, client, baseURL+"/v1/render/helm", http.MethodPost, body, nil)
		result <- renderHTTPResult{response: response, body: responseBody}
	}()
	return result
}

func newTestServer(t *testing.T, config ServerConfig) (*Server, *httptest.Server, *http.Client) {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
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
	setAuthorizedHeaders(request)
	if mutate != nil {
		mutate(request)
	}
	response, err := client.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	responseBody, err := io.ReadAll(response.Body)
	_ = response.Body.Close()
	if err != nil {
		t.Fatal(err)
	}
	return response, responseBody
}

func setAuthorizedHeaders(request *http.Request) {
	request.Header.Set("Origin", testOrigin)
	request.Header.Set("X-KubeCanvas-Session", testToken)
	request.Header.Set("Content-Type", "application/json")
}

func marshalEnvelope(t *testing.T, req Envelope) []byte {
	t.Helper()
	body, err := json.Marshal(req)
	if err != nil {
		t.Fatal(err)
	}
	return body
}

func waitForJobState(t *testing.T, server *Server, id, state string) {
	t.Helper()
	deadline := time.Now().Add(time.Second)
	for time.Now().Before(deadline) {
		server.mu.Lock()
		job := server.jobs[id]
		current := ""
		if job != nil {
			current = job.state
		}
		server.mu.Unlock()
		if current == state {
			return
		}
		time.Sleep(time.Millisecond)
	}
	t.Fatalf("job did not reach state %s", state)
}

func waitForPending(t *testing.T, server *Server, expected int) {
	t.Helper()
	deadline := time.Now().Add(time.Second)
	for time.Now().Before(deadline) {
		server.mu.Lock()
		pending := server.pending
		server.mu.Unlock()
		if pending == expected {
			return
		}
		time.Sleep(time.Millisecond)
	}
	t.Fatalf("pending jobs did not reach %d", expected)
}
