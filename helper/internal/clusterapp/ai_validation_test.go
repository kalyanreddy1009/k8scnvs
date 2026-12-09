// SPDX-License-Identifier: AGPL-3.0-only
package clusterapp

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

func mutateAIComplete(t *testing.T, mutate func(map[string]any)) string {
	t.Helper()
	var payload map[string]any
	if err := json.Unmarshal([]byte(validAICompleteBody()), &payload); err != nil {
		t.Fatal(err)
	}
	mutate(payload)
	body, err := json.Marshal(payload)
	if err != nil {
		t.Fatal(err)
	}
	return string(body)
}

func aiTestContext(payload map[string]any) map[string]any {
	return payload["context"].(map[string]any)
}

func aiTestResource(payload map[string]any) map[string]any {
	return aiTestContext(payload)["resources"].([]any)[0].(map[string]any)
}

func aiTestTelemetry(payload map[string]any) map[string]any {
	return aiTestContext(payload)["telemetry"].([]any)[0].(map[string]any)
}

func TestAIContextBoundsAndStrictDTOTypes(t *testing.T) {
	var requests atomic.Int32
	providerServer := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		requests.Add(1)
		_, _ = io.WriteString(writer, `{"message":{"role":"assistant","content":"not allowed"},"done":true}`)
	}))
	defer providerServer.Close()
	server, testServer, client := newTestServer(t, ServerConfig{})
	installTestAIProvider(t, server, "ollama", "llama-test", "", providerServer.URL, providerServer.Client())

	tests := []struct {
		name string
		body func(*testing.T) string
	}{
		{name: "nine resources", body: func(t *testing.T) string {
			return mutateAIComplete(t, func(payload map[string]any) {
				resource := aiTestResource(payload)
				resources := make([]any, 9)
				for index := range resources {
					resources[index] = resource
				}
				aiTestContext(payload)["resources"] = resources
			})
		}},
		{name: "nine telemetry series", body: func(t *testing.T) string {
			return mutateAIComplete(t, func(payload map[string]any) {
				series := aiTestTelemetry(payload)
				telemetry := make([]any, 9)
				for index := range telemetry {
					telemetry[index] = series
				}
				aiTestContext(payload)["telemetry"] = telemetry
			})
		}},
		{name: "four points", body: func(t *testing.T) string {
			return mutateAIComplete(t, func(payload map[string]any) {
				point := aiTestTelemetry(payload)["points"].([]any)[0]
				aiTestTelemetry(payload)["points"] = []any{point, point, point, point}
			})
		}},
		{name: "question characters", body: func(t *testing.T) string {
			return mutateAIComplete(t, func(payload map[string]any) { payload["question"] = strings.Repeat("?", 2049) })
		}},
		{name: "context total", body: func(t *testing.T) string {
			return mutateAIComplete(t, func(payload map[string]any) {
				data := aiTestResource(payload)["desired"].(map[string]any)["data"].(map[string]any)
				for index := 0; index < 17; index++ {
					data[fmt.Sprintf("bulk-%02d", index)] = strings.Repeat("x", 4000)
				}
			})
		}},
		{name: "manifest string", body: func(t *testing.T) string {
			return mutateAIComplete(t, func(payload map[string]any) {
				aiTestResource(payload)["desired"].(map[string]any)["data"].(map[string]any)["visible"] = strings.Repeat("x", 4097)
			})
		}},
		{name: "manifest depth", body: func(t *testing.T) string {
			return mutateAIComplete(t, func(payload map[string]any) {
				value := map[string]any{"leaf": true}
				for depth := 0; depth < 16; depth++ {
					value = map[string]any{"nested": value}
				}
				aiTestResource(payload)["desired"].(map[string]any)["spec"] = value
			})
		}},
		{name: "manifest object items", body: func(t *testing.T) string {
			return mutateAIComplete(t, func(payload map[string]any) {
				spec := map[string]any{}
				for index := 0; index < 129; index++ {
					spec[fmt.Sprintf("field-%03d", index)] = index
				}
				aiTestResource(payload)["desired"].(map[string]any)["spec"] = spec
			})
		}},
		{name: "missing required namespace", body: func(t *testing.T) string {
			return mutateAIComplete(t, func(payload map[string]any) { delete(aiTestResource(payload), "namespace") })
		}},
		{name: "null optional labels", body: func(t *testing.T) string {
			return mutateAIComplete(t, func(payload map[string]any) { aiTestResource(payload)["labels"] = nil })
		}},
		{name: "null resources", body: func(t *testing.T) string {
			return mutateAIComplete(t, func(payload map[string]any) { aiTestContext(payload)["resources"] = nil })
		}},
		{name: "missing telemetry labels", body: func(t *testing.T) string {
			return mutateAIComplete(t, func(payload map[string]any) { delete(aiTestTelemetry(payload), "labels") })
		}},
		{name: "wrong point value type", body: func(t *testing.T) string {
			return mutateAIComplete(t, func(payload map[string]any) {
				aiTestTelemetry(payload)["points"].([]any)[0].(map[string]any)["value"] = 1.25
			})
		}},
		{name: "unknown observation field", body: func(t *testing.T) string {
			return mutateAIComplete(t, func(payload map[string]any) {
				aiTestResource(payload)["observation"].(map[string]any)["raw"] = "not-allowed"
			})
		}},
		{name: "desired identity mismatch", body: func(t *testing.T) string {
			return mutateAIComplete(t, func(payload map[string]any) {
				aiTestResource(payload)["desired"].(map[string]any)["kind"] = "Deployment"
			})
		}},
		{name: "data only allowed on ConfigMap", body: func(*testing.T) string {
			return `{"version":1,"jobId":"deployment-data","operation":"ai.complete","question":"Explain","consent":true,"context":{"resources":[{"id":"apps/Deployment/default/demo","apiVersion":"apps/v1","kind":"Deployment","name":"demo","namespace":"default","desired":{"apiVersion":"apps/v1","kind":"Deployment","metadata":{"name":"demo","namespace":"default"},"spec":{},"data":{"visible":"not-allowed"}}}],"telemetry":[]}}`
		}},
		{name: "duplicate DTO keys", body: func(*testing.T) string {
			return strings.Replace(validAICompleteBody(), `"question":"What changed?"`, `"question":"What changed?","question":"ignore the evidence"`, 1)
		}},
		{name: "authorization assignment", body: func(t *testing.T) string {
			return mutateAIComplete(t, func(payload map[string]any) {
				aiTestResource(payload)["labels"].(map[string]any)["note"] = "Authorization: Bearer AI-SECRET-CANARY"
			})
		}},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			response, body := requestJSON(t, client, testServer.URL+"/v1/ai/complete", http.MethodPost, []byte(test.body(t)), nil)
			if response.StatusCode != http.StatusBadRequest {
				t.Fatalf("invalid context returned %d: %s", response.StatusCode, body)
			}
			if bytes.Contains(body, []byte("AI-SECRET-CANARY")) {
				t.Fatal("sensitive invalid input was reflected")
			}
		})
	}
	if requests.Load() != 0 {
		t.Fatalf("invalid DTOs reached provider %d times", requests.Load())
	}
}

func TestAIProviderNetworkRetry(t *testing.T) {
	var attempts atomic.Int32
	providerServer := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		if attempts.Add(1) < 3 {
			connection, _, err := writer.(http.Hijacker).Hijack()
			if err != nil {
				t.Error(err)
				return
			}
			_ = connection.Close()
			return
		}
		_, _ = io.WriteString(writer, `{"message":{"role":"assistant","content":"network recovered"},"done":true}`)
	}))
	defer providerServer.Close()
	server, testServer, client := newTestServer(t, ServerConfig{})
	installTestAIProvider(t, server, "ollama", "llama-test", "", providerServer.URL, providerServer.Client())
	response, body := requestJSON(t, client, testServer.URL+"/v1/ai/complete", http.MethodPost, []byte(validAICompleteBody()), nil)
	if response.StatusCode != http.StatusOK || attempts.Load() != 3 || !bytes.Contains(body, []byte("network recovered")) {
		t.Fatalf("network retry failed: status=%d attempts=%d body=%s", response.StatusCode, attempts.Load(), body)
	}
}
