// SPDX-License-Identifier: AGPL-3.0-only
package clusterapp

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"k8scnvs.local/helper/internal/cluster"
)

func TestCloudExecPrepareRouteReturnsOnlySanitizedPlans(t *testing.T) {
	server, testServer, client := newTestServer(t, ServerConfig{})
	calls := 0
	server.prepareCloudExec = func(kubeconfig, contextName string) (*cluster.CloudExecPreparation, *cluster.Error) {
		calls++
		if kubeconfig != "kubeconfig-canary-91af" || contextName != "selected" {
			return nil, &cluster.Error{Code: "INVALID_REQUEST", Message: "invalid prepare arguments"}
		}
		return &cluster.CloudExecPreparation{
			Contexts: []cluster.Context{{Name: "selected", Cluster: "cluster", Namespace: "default"}},
			Plans:    []cluster.CloudExecPlan{{Provider: "gke", Context: "selected", Server: "https://cluster.example", ResolvedCommand: `C:\\Program Files\\Google\\plugin.exe`, Args: []string{}}},
		}, nil
	}
	response, body := requestJSON(t, client, testServer.URL+"/v1/cluster/exec/prepare", http.MethodPost,
		[]byte(`{"version":1,"kubeconfig":"kubeconfig-canary-91af","context":"selected"}`), nil)
	if response.StatusCode != http.StatusOK || calls != 1 {
		t.Fatalf("prepare returned %d calls=%d", response.StatusCode, calls)
	}
	var result cluster.CloudExecPreparation
	if err := json.Unmarshal(body, &result); err != nil || len(result.Contexts) != 1 || len(result.Plans) != 1 || result.Plans[0].Context != "selected" {
		t.Fatalf("invalid prepare response %+v %v", result, err)
	}
	if bytes.Contains(body, []byte("kubeconfig-canary")) || bytes.Contains(body, []byte("token-canary")) {
		t.Fatalf("prepare echoed credential material: %s", body)
	}
}

func TestCloudExecPrepareStrictJSONAndErrorContract(t *testing.T) {
	server, testServer, client := newTestServer(t, ServerConfig{})
	server.prepareCloudExec = func(string, string) (*cluster.CloudExecPreparation, *cluster.Error) {
		return nil, &cluster.Error{Code: "CLOUD_EXEC_INVALID", Message: "cloud exec configuration is not allowlisted"}
	}
	for _, body := range []string{
		`{}`,
		`{"version":1,"kubeconfig":"x","unknown":true}`,
		`{"version":1,"kubeconfig":"x"} {}`,
	} {
		response, _ := requestJSON(t, client, testServer.URL+"/v1/cluster/exec/prepare", http.MethodPost, []byte(body), nil)
		if response.StatusCode != http.StatusBadRequest {
			t.Fatalf("invalid prepare request returned %d", response.StatusCode)
		}
	}
	response, body := requestJSON(t, client, testServer.URL+"/v1/cluster/exec/prepare", http.MethodPost, []byte(`{"version":1,"kubeconfig":"x"}`), nil)
	if response.StatusCode != http.StatusBadRequest || !strings.Contains(string(body), "CLOUD_EXEC_INVALID") {
		t.Fatalf("prepare error contract returned %d: %s", response.StatusCode, body)
	}
}

func TestCloudExecSnapshotConfirmationIsPassedExactly(t *testing.T) {
	server, testServer, client := newTestServer(t, ServerConfig{})
	plan := cluster.CloudExecPlan{Provider: "eks", Context: "selected", Server: "https://cluster.example", ResolvedCommand: `C:\\Program Files\\Amazon\\aws.exe`, Args: []string{"eks", "get-token", "--cluster-name", "demo"}}
	calls := 0
	server.collectWithCloudExec = func(_ context.Context, kubeconfig, contextName, namespace string, confirmation *cluster.CloudExecPlan) (*cluster.Result, *cluster.Error) {
		calls++
		if kubeconfig != "virtual" || contextName != "selected" || namespace != "default" || confirmation == nil || confirmation.Provider != plan.Provider || confirmation.Context != plan.Context || confirmation.Server != plan.Server || confirmation.ResolvedCommand != plan.ResolvedCommand || len(confirmation.Args) != len(plan.Args) {
			return nil, &cluster.Error{Code: "CLOUD_EXEC_REQUIRED", Message: "confirmation mismatch"}
		}
		return &cluster.Result{Resources: []cluster.ObservedResource{}, Warnings: []cluster.Warning{}, Provenance: cluster.Provenance{Context: "selected", ResourceVersions: map[string]string{}}}, nil
	}
	body, _ := json.Marshal(map[string]any{
		"version": 1, "jobId": "cloud", "operation": "cluster.snapshot", "kubeconfig": "virtual", "context": "selected", "namespace": "default", "cloudExecConfirmation": plan,
	})
	response, responseBody := requestJSON(t, client, testServer.URL+"/v1/cluster/snapshot", http.MethodPost, body, nil)
	if response.StatusCode != http.StatusOK || calls != 1 || bytes.Contains(responseBody, []byte("virtual")) {
		t.Fatalf("confirmed snapshot returned %d calls=%d body=%s", response.StatusCode, calls, responseBody)
	}

	for _, route := range []string{"/v1/cluster/snapshot", "/v1/cluster/watch"} {
		invalid := []byte(`{"version":1,"jobId":"cloud-invalid","operation":"cluster.snapshot","kubeconfig":"virtual","context":"selected","cloudExecConfirmation":{"provider":"eks","context":"selected","server":"https://cluster.example","resolvedCommand":"x","args":[],"unknown":true}}`)
		if route == "/v1/cluster/watch" {
			invalid = []byte(`{"version":1,"jobId":"cloud-invalid","operation":"cluster.watch","kubeconfig":"virtual","context":"selected","resourceVersions":{},"cloudExecConfirmation":{"provider":"eks","context":"selected","server":"https://cluster.example","resolvedCommand":"x","args":[],"unknown":true}}`)
		}
		response, _ := requestJSON(t, client, testServer.URL+route, http.MethodPost, invalid, nil)
		if response.StatusCode != http.StatusBadRequest {
			t.Fatalf("unknown confirmation field on %s returned %d", route, response.StatusCode)
		}
	}
}

func TestCloudExecWatchConfirmationIsPassedExactly(t *testing.T) {
	server, testServer, client := newTestServer(t, ServerConfig{})
	plan := cluster.CloudExecPlan{Provider: "gke", Context: "selected", Server: "https://cluster.example", ResolvedCommand: `C:\\Program Files\\Google\\plugin.exe`, Args: []string{}}
	calls := 0
	server.watch = func(_ context.Context, request cluster.WatchRequest, _ func(cluster.WatchEvent) bool) *cluster.Error {
		calls++
		if request.CloudExecConfirmation == nil || request.CloudExecConfirmation.Provider != plan.Provider || request.CloudExecConfirmation.Context != plan.Context || request.CloudExecConfirmation.Server != plan.Server {
			return &cluster.Error{Code: "CLOUD_EXEC_REQUIRED", Message: "confirmation mismatch"}
		}
		return &cluster.Error{Code: "CLOUD_EXEC_REQUIRED", Message: "stopped after confirmation check"}
	}
	body, _ := json.Marshal(map[string]any{
		"version": 1, "jobId": "cloud-watch", "operation": "cluster.watch", "kubeconfig": "virtual-token-canary", "context": "selected", "resourceVersions": map[string]string{}, "cloudExecConfirmation": plan,
	})
	response, responseBody := requestJSON(t, client, testServer.URL+"/v1/cluster/watch", http.MethodPost, body, nil)
	if calls != 1 || !strings.Contains(string(responseBody), "CLOUD_EXEC_REQUIRED") || bytes.Contains(responseBody, []byte("virtual-token-canary")) {
		t.Fatalf("confirmed watch status=%d calls=%d body=%s", response.StatusCode, calls, responseBody)
	}
}
