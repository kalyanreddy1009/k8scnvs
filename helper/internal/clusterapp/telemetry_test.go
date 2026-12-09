// SPDX-License-Identifier: AGPL-3.0-only
package clusterapp

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"k8scnvs.local/helper/internal/telemetry"
)

type fixtureTelemetryProvider struct {
	id          string
	destination string
	query       func(context.Context, telemetry.QueryRequest) (*telemetry.Result, error)
}

func (provider *fixtureTelemetryProvider) ID() string          { return provider.id }
func (provider *fixtureTelemetryProvider) Destination() string { return provider.destination }
func (provider *fixtureTelemetryProvider) Query(ctx context.Context, request telemetry.QueryRequest) (*telemetry.Result, error) {
	return provider.query(ctx, request)
}

func TestTelemetryProvidersAreStartupApprovedOnly(t *testing.T) {
	_, testServer, client := newTestServer(t, ServerConfig{})
	response, body := requestJSON(t, client, testServer.URL+"/v1/telemetry/providers", http.MethodPost, []byte(`{"version":1,"operation":"telemetry.providers"}`), nil)
	if response.StatusCode != http.StatusOK || !bytes.Contains(body, []byte(`"providers":[]`)) {
		t.Fatalf("unconfigured providers were not empty: %d %s", response.StatusCode, body)
	}

	_, testServer, client = newTestServer(t, ServerConfig{TelemetryPrometheusURL: "http://127.0.0.1:9090", TelemetryOpenTelemetryURL: "http://[::1]:19090"})
	response, body = requestJSON(t, client, testServer.URL+"/v1/telemetry/providers", http.MethodPost, []byte(`{"version":1,"operation":"telemetry.providers"}`), nil)
	if response.StatusCode != http.StatusOK {
		t.Fatalf("providers returned %d: %s", response.StatusCode, body)
	}
	var listed struct {
		Providers []telemetry.ProviderInfo `json:"providers"`
	}
	if err := json.Unmarshal(body, &listed); err != nil {
		t.Fatal(err)
	}
	if len(listed.Providers) != 2 || listed.Providers[0].ID != telemetry.ProviderPrometheus || listed.Providers[0].Destination != "http://127.0.0.1:9090" || listed.Providers[1].ID != telemetry.ProviderOpenTelemetry || listed.Providers[1].Destination != "http://[::1]:19090" {
		t.Fatalf("unexpected startup-approved destinations: %+v", listed.Providers)
	}
	response, _ = requestJSON(t, client, testServer.URL+"/v1/telemetry/providers", http.MethodPost, []byte(`{"version":1,"operation":"telemetry.providers","jobId":"not-allowed"}`), nil)
	if response.StatusCode != http.StatusBadRequest {
		t.Fatal("providers accepted an unknown job field")
	}
}

func TestTelemetryQueryResponseContract(t *testing.T) {
	server, testServer, client := newTestServer(t, ServerConfig{})
	provider := &fixtureTelemetryProvider{id: telemetry.ProviderPrometheus, destination: "http://127.0.0.1:9090"}
	provider.query = func(_ context.Context, request telemetry.QueryRequest) (*telemetry.Result, error) {
		if request.Query != `rate(http_requests_total[5m])` || request.RangeSeconds != 60 || request.StepSeconds != 15 {
			return nil, &telemetry.Error{Code: "INVALID_REQUEST", Message: "invalid fixture arguments"}
		}
		return &telemetry.Result{
			Status: "complete", ResultType: "matrix",
			Series:     []telemetry.Series{{Metric: "http_requests_total", Labels: map[string]string{"source": "helper", "destination": "primary"}, Values: []telemetry.Point{{Timestamp: "1700000000.125", Value: "1.2500"}}}},
			Warnings:   []telemetry.Warning{},
			Provenance: telemetry.Provenance{QueriedAt: "2026-01-01T00:00:00Z", Start: "2026-01-01T00:00:00Z", End: "2026-01-01T00:01:00Z", StepSeconds: 15},
		}, nil
	}
	server.telemetryProviders = map[string]telemetry.Provider{provider.ID(): provider}
	body := []byte(`{"version":1,"jobId":"metrics-1","operation":"telemetry.query","provider":"prometheus","query":"rate(http_requests_total[5m])","rangeSeconds":60,"stepSeconds":15}`)
	response, responseBody := requestJSON(t, client, testServer.URL+"/v1/telemetry/query", http.MethodPost, body, nil)
	if response.StatusCode != http.StatusOK {
		t.Fatalf("query returned %d: %s", response.StatusCode, responseBody)
	}
	var result telemetry.QueryResponse
	if err := json.Unmarshal(responseBody, &result); err != nil {
		t.Fatal(err)
	}
	if result.JobID != "metrics-1" || result.Status != "complete" || result.Provider != telemetry.ProviderPrometheus || result.ResultType != "matrix" || len(result.Series) != 1 || result.Series[0].Values[0].Timestamp != "1700000000.125" || result.Series[0].Values[0].Value != "1.2500" || result.Warnings == nil || result.Provenance.StepSeconds != 15 {
		t.Fatalf("query response does not match contract: %+v", result)
	}
}

func TestTelemetryStrictRequestsAndStableFailures(t *testing.T) {
	server, testServer, client := newTestServer(t, ServerConfig{})
	provider := &fixtureTelemetryProvider{id: telemetry.ProviderPrometheus, destination: "http://127.0.0.1:9090", query: func(context.Context, telemetry.QueryRequest) (*telemetry.Result, error) {
		return nil, &telemetry.Error{Code: "TELEMETRY_UNAVAILABLE", Message: "telemetry provider unavailable", Retryable: true}
	}}
	server.telemetryProviders = map[string]telemetry.Provider{provider.ID(): provider}
	invalid := []string{
		`{}`,
		`{"version":1,"jobId":"job","operation":"wrong","provider":"prometheus","query":"up","rangeSeconds":0,"stepSeconds":0}`,
		`{"version":1,"jobId":"bad id","operation":"telemetry.query","provider":"prometheus","query":"up","rangeSeconds":0,"stepSeconds":0}`,
		`{"version":1,"jobId":"job","operation":"telemetry.query","provider":"other","query":"up","rangeSeconds":0,"stepSeconds":0}`,
		`{"version":1,"jobId":"job","operation":"telemetry.query","provider":"prometheus","query":" ","rangeSeconds":0,"stepSeconds":0}`,
		`{"version":1,"jobId":"job","operation":"telemetry.query","provider":"prometheus","query":"up","rangeSeconds":60,"stepSeconds":4}`,
		`{"version":1,"jobId":"job","operation":"telemetry.query","provider":"prometheus","query":"up","rangeSeconds":0,"stepSeconds":0,"unknown":true}`,
	}
	for index, body := range invalid {
		response, _ := requestJSON(t, client, testServer.URL+"/v1/telemetry/query", http.MethodPost, []byte(body), nil)
		if response.StatusCode != http.StatusBadRequest {
			t.Errorf("invalid telemetry request at index %d returned %d", index, response.StatusCode)
		}
	}
	response, body := requestJSON(t, client, testServer.URL+"/v1/telemetry/query", http.MethodPost, []byte(`{"version":1,"jobId":"job","operation":"telemetry.query","provider":"prometheus","query":"secret raw query","rangeSeconds":0,"stepSeconds":0}`), nil)
	var failure struct {
		JobID string `json:"jobId"`
		Error struct {
			Code    string `json:"code"`
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.Unmarshal(body, &failure); err != nil {
		t.Fatal(err)
	}
	if response.StatusCode == http.StatusOK || failure.JobID != "job" || failure.Error.Code != "TELEMETRY_UNAVAILABLE" || strings.Contains(string(body), "secret raw query") {
		t.Fatalf("unsafe telemetry failure: status=%d code=%s", response.StatusCode, failure.Error.Code)
	}
}

func TestTelemetryActiveJobConflictLimitAndDisconnect(t *testing.T) {
	server, testServer, client := newTestServer(t, ServerConfig{})
	started := make(chan string, 2)
	release := make(chan struct{})
	var queries sync.WaitGroup
	provider := &fixtureTelemetryProvider{id: telemetry.ProviderPrometheus, destination: "http://127.0.0.1:9090", query: func(ctx context.Context, request telemetry.QueryRequest) (*telemetry.Result, error) {
		started <- request.Query
		select {
		case <-release:
			return &telemetry.Result{Status: "complete", ResultType: "vector", Series: []telemetry.Series{}, Warnings: []telemetry.Warning{}}, nil
		case <-ctx.Done():
			return nil, &telemetry.Error{Code: "TELEMETRY_UNAVAILABLE", Message: "telemetry provider unavailable", Retryable: true}
		}
	}}
	server.telemetryProviders = map[string]telemetry.Provider{provider.ID(): provider}
	query := func(jobID string) {
		defer queries.Done()
		body := []byte(`{"version":1,"jobId":"` + jobID + `","operation":"telemetry.query","provider":"prometheus","query":"` + jobID + `","rangeSeconds":0,"stepSeconds":0}`)
		response, _ := requestJSON(t, client, testServer.URL+"/v1/telemetry/query", http.MethodPost, body, nil)
		if response.StatusCode != 499 {
			t.Errorf("cancelled query %s returned %d", jobID, response.StatusCode)
		}
	}
	queries.Add(2)
	go query("one")
	<-started
	go query("two")
	<-started

	response, _ := requestJSON(t, client, testServer.URL+"/v1/telemetry/query", http.MethodPost, []byte(`{"version":1,"jobId":"three","operation":"telemetry.query","provider":"prometheus","query":"up","rangeSeconds":0,"stepSeconds":0}`), nil)
	if response.StatusCode != http.StatusTooManyRequests {
		t.Fatalf("third active telemetry query returned %d", response.StatusCode)
	}
	response, _ = requestJSON(t, client, testServer.URL+"/v1/cluster/snapshot", http.MethodPost, []byte(`{"version":1,"jobId":"one","operation":"cluster.snapshot","kubeconfig":"virtual","context":"selected"}`), nil)
	if response.StatusCode != http.StatusConflict {
		t.Fatalf("active telemetry jobId did not conflict with snapshot: %d", response.StatusCode)
	}
	response, body := requestJSON(t, client, testServer.URL+"/v1/cluster/disconnect", http.MethodPost, []byte(`{"version":1,"operation":"cluster.disconnect"}`), nil)
	if response.StatusCode != http.StatusOK || !strings.Contains(string(body), "disconnected") {
		t.Fatalf("disconnect failed: %d %s", response.StatusCode, body)
	}
	waitDone := make(chan struct{})
	go func() { queries.Wait(); close(waitDone) }()
	select {
	case <-waitDone:
	case <-time.After(2 * time.Second):
		close(release)
		t.Fatal("disconnect did not cancel active telemetry jobs")
	}
	server.mu.Lock()
	active, jobs := len(server.active), server.telemetryJobs
	server.mu.Unlock()
	if active != 0 || jobs != 0 {
		t.Fatalf("active telemetry state leaked: active=%d jobs=%d", active, jobs)
	}
}

func TestTelemetryProviderNilResultIsSafe(t *testing.T) {
	server, testServer, client := newTestServer(t, ServerConfig{})
	provider := &fixtureTelemetryProvider{id: telemetry.ProviderPrometheus, destination: "http://127.0.0.1:9090", query: func(context.Context, telemetry.QueryRequest) (*telemetry.Result, error) {
		return nil, nil
	}}
	server.telemetryProviders = map[string]telemetry.Provider{provider.ID(): provider}
	response, body := requestJSON(t, client, testServer.URL+"/v1/telemetry/query", http.MethodPost, []byte(`{"version":1,"jobId":"nil","operation":"telemetry.query","provider":"prometheus","query":"up","rangeSeconds":0,"stepSeconds":0}`), nil)
	if response.StatusCode == http.StatusOK || !strings.Contains(string(body), "TELEMETRY_UNAVAILABLE") {
		t.Fatalf("nil provider result was not safe: %d %s", response.StatusCode, body)
	}
}
