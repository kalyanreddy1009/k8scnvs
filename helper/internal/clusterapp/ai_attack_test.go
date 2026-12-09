// SPDX-License-Identifier: AGPL-3.0-only
package clusterapp

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

func TestAIClientReviewSmugglingAttacksRejectBeforeProvider(t *testing.T) {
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
		{name: "Unicode escaped embedded manifest", body: func(*testing.T) string {
			return strings.Replace(validAICompleteBody(), `"visible":"desired"`, `"visible":"\u0061piVersion: v1\\n\u006bind: Secret\\nmetadata:\\n  name: hidden"`, 1)
		}},
		{name: "quoted embedded JSON Secret", body: func(t *testing.T) string {
			return mutateAIComplete(t, func(payload map[string]any) {
				aiTestResource(payload)["desired"].(map[string]any)["data"].(map[string]any)["visible"] = `{"apiVersion":"v1","kind":"Secret","data":{"password":"AI-QUOTED-JSON-CANARY"}}`
			})
		}},
		{name: "whitespace embedded JSON Secret", body: func(t *testing.T) string {
			return mutateAIComplete(t, func(payload map[string]any) {
				aiTestResource(payload)["desired"].(map[string]any)["data"].(map[string]any)["visible"] = `{"apiVersion" : "v1", "kind" : "Secret", "metadata" : {"name" : "hidden"}}`
			})
		}},
		{name: "NFKC whitespace embedded JSON Secret", body: func(t *testing.T) string {
			return mutateAIComplete(t, func(payload map[string]any) {
				aiTestResource(payload)["desired"].(map[string]any)["data"].(map[string]any)["visible"] = `{"ａｐｉＶｅｒｓｉｏｎ" : "v1", "ｋｉｎｄ" : "Secret", "metadata" : {"name" : "hidden"}}`
			})
		}},
		{name: "literal Unicode escapes in embedded JSON Secret", body: func(t *testing.T) string {
			return mutateAIComplete(t, func(payload map[string]any) {
				aiTestResource(payload)["desired"].(map[string]any)["data"].(map[string]any)["visible"] = `{"\u0061piVersion":"v1","\u006bind":"Secret","metadata":{"name":"hidden"}}`
			})
		}},
		{name: "surrogate pair Unicode escapes in embedded JSON Secret", body: func(t *testing.T) string {
			return mutateAIComplete(t, func(payload map[string]any) {
				aiTestResource(payload)["desired"].(map[string]any)["data"].(map[string]any)["visible"] = `{"\uD835\uDC1ApiVersion":"v1","\uD835\uDC24ind":"Secret","metadata":{"name":"hidden"}}`
			})
		}},
		{name: "surrogate pair Unicode escapes in embedded YAML Secret", body: func(t *testing.T) string {
			return mutateAIComplete(t, func(payload map[string]any) {
				aiTestResource(payload)["desired"].(map[string]any)["data"].(map[string]any)["visible"] = "\\uD835\\uDC1ApiVersion: v1\n\\uD835\\uDC24ind: Secret\nmetadata:\n  name: hidden"
			})
		}},
		{name: "literal Unicode escapes in embedded YAML Secret", body: func(t *testing.T) string {
			return mutateAIComplete(t, func(payload map[string]any) {
				aiTestResource(payload)["desired"].(map[string]any)["data"].(map[string]any)["visible"] = "\"\\u0061piVersion\": v1\n\"\\u006bind\": Secret\nmetadata:\n  name: hidden"
			})
		}},
		{name: "ambiguous embedded manifest", body: func(t *testing.T) string {
			return mutateAIComplete(t, func(payload map[string]any) {
				aiTestResource(payload)["desired"].(map[string]any)["data"].(map[string]any)["visible"] = `{"apiVersion" : "v1", "kind" : "Secret",`
			})
		}},
		{name: "nested template annotations", body: func(t *testing.T) string {
			return mutateAIComplete(t, func(payload map[string]any) {
				aiTestResource(payload)["desired"].(map[string]any)["spec"].(map[string]any)["template"] = map[string]any{"metadata": map[string]any{"annotations": map[string]any{"team": "hidden"}}}
			})
		}},
		{name: "nested template status", body: func(t *testing.T) string {
			return mutateAIComplete(t, func(payload map[string]any) {
				aiTestResource(payload)["desired"].(map[string]any)["spec"].(map[string]any)["template"] = map[string]any{"status": map[string]any{"ready": true}}
			})
		}},
		{name: "nested template managedFields", body: func(t *testing.T) string {
			return mutateAIComplete(t, func(payload map[string]any) {
				aiTestResource(payload)["desired"].(map[string]any)["spec"].(map[string]any)["template"] = map[string]any{"metadata": map[string]any{"managedFields": []any{map[string]any{"manager": "hidden"}}}}
			})
		}},
		{name: "NFKC sensitive key", body: func(t *testing.T) string {
			return mutateAIComplete(t, func(payload map[string]any) {
				aiTestResource(payload)["desired"].(map[string]any)["data"].(map[string]any)["ｐａｓｓｗｏｒｄ"] = "AI-NFKC-CANARY"
			})
		}},
		{name: "format sensitive key", body: func(t *testing.T) string {
			return mutateAIComplete(t, func(payload map[string]any) {
				aiTestResource(payload)["desired"].(map[string]any)["data"].(map[string]any)["pass\u200bword"] = "AI-FORMAT-CANARY"
			})
		}},
		{name: "NFKC sensitive value", body: func(t *testing.T) string {
			return mutateAIComplete(t, func(payload map[string]any) {
				aiTestResource(payload)["labels"].(map[string]any)["note"] = "ＰＡＳＳＷＯＲＤ: AI-NFKC-CANARY"
			})
		}},
		{name: "zero width sensitive value", body: func(t *testing.T) string {
			return mutateAIComplete(t, func(payload map[string]any) {
				aiTestResource(payload)["labels"].(map[string]any)["note"] = "pass\u200bword: AI-ZERO-WIDTH-CANARY"
			})
		}},
		{name: "question NFKC sensitive assignment", body: func(t *testing.T) string {
			return mutateAIComplete(t, func(payload map[string]any) { payload["question"] = "ＴＯＫＥＮ: AI-QUESTION-CANARY" })
		}},
		{name: "question PEM", body: func(t *testing.T) string {
			return mutateAIComplete(t, func(payload map[string]any) {
				payload["question"] = "-----BEGIN PRIVATE KEY-----\nAI-QUESTION-CANARY\n-----END PRIVATE KEY-----"
			})
		}},
		{name: "question embedded manifest", body: func(t *testing.T) string {
			return mutateAIComplete(t, func(payload map[string]any) {
				payload["question"] = "apiVersion: v1\nkind: Secret\nmetadata:\n  name: hidden"
			})
		}},
		{name: "question UTF-8 byte cap", body: func(t *testing.T) string {
			return mutateAIComplete(t, func(payload map[string]any) { payload["question"] = strings.Repeat("é", 1025) })
		}},
		{name: "observed payload without observation provenance", body: func(t *testing.T) string {
			return mutateAIComplete(t, func(payload map[string]any) { delete(aiTestResource(payload), "observation") })
		}},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			response, body := requestJSON(t, client, testServer.URL+"/v1/ai/complete", http.MethodPost, []byte(test.body(t)), nil)
			if response.StatusCode != http.StatusBadRequest {
				t.Fatalf("attack returned %d: %s", response.StatusCode, body)
			}
			if bytes.Contains(body, []byte("CANARY")) {
				t.Fatalf("attack canary was reflected: %s", body)
			}
		})
	}
	if requests.Load() != 0 {
		t.Fatalf("client-review attacks reached provider %d times", requests.Load())
	}
}

func TestAIConfigMapStringsRemainValid(t *testing.T) {
	var requests atomic.Int32
	providerServer := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		requests.Add(1)
		_, _ = io.WriteString(writer, `{"message":{"role":"assistant","content":"grounded"},"done":true}`)
	}))
	defer providerServer.Close()
	server, testServer, client := newTestServer(t, ServerConfig{})
	installTestAIProvider(t, server, "ollama", "llama-test", "", providerServer.URL, providerServer.Client())

	values := []string{
		"feature: enabled",
		`{"visible":"actual"}`,
		"visible: actual\nother: value",
		`{"apiVersion":"not-a-resource"}`,
		"kind: ConfigMap",
		"apiVersion and kind are Kubernetes document fields",
	}
	for _, value := range values {
		body := mutateAIComplete(t, func(payload map[string]any) {
			aiTestResource(payload)["desired"].(map[string]any)["data"].(map[string]any)["visible"] = value
		})
		response, responseBody := requestJSON(t, client, testServer.URL+"/v1/ai/complete", http.MethodPost, []byte(body), nil)
		if response.StatusCode != http.StatusOK {
			t.Fatalf("safe ConfigMap string returned %d: %s", response.StatusCode, responseBody)
		}
	}
	if got := requests.Load(); got != int32(len(values)) {
		t.Fatalf("safe ConfigMap strings caused %d provider calls, want %d", got, len(values))
	}
}

type countingAIProvider struct{ completions atomic.Int32 }

func (provider *countingAIProvider) ID() string          { return "ollama" }
func (provider *countingAIProvider) Model() string       { return "llama-test" }
func (provider *countingAIProvider) Destination() string { return ollamaProductionDestination }
func (provider *countingAIProvider) Processing() string  { return "local" }
func (provider *countingAIProvider) Complete(context.Context, []aiMessage) (string, *aiProviderError) {
	provider.completions.Add(1)
	return "not allowed", nil
}

func TestAIPreCancelledRequestDoesNoProviderWork(t *testing.T) {
	server, _, _ := newTestServer(t, ServerConfig{})
	provider := &countingAIProvider{}
	server.ai = &aiService{provider: provider}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	request := httptest.NewRequest(http.MethodPost, "http://"+server.host+"/v1/ai/complete", strings.NewReader(validAICompleteBody())).WithContext(ctx)
	request.Host = server.host
	request.Header.Set("Origin", testOrigin)
	request.Header.Set("X-K8scnvs-Session", testToken)
	request.Header.Set("Content-Type", "application/json")
	response := httptest.NewRecorder()
	server.ServeHTTP(response, request)
	if response.Code != 499 || provider.completions.Load() != 0 {
		t.Fatalf("pre-cancelled request did provider work: status=%d completions=%d", response.Code, provider.completions.Load())
	}
	server.mu.Lock()
	active, jobs := len(server.active), server.aiJobs
	server.mu.Unlock()
	if active != 0 || jobs != 0 {
		t.Fatalf("pre-cancelled request leaked state: active=%d jobs=%d", active, jobs)
	}
}

func TestAIProviderContextIsCanonicalAndDetachedAfterValidation(t *testing.T) {
	raw := []byte(validAICompleteBody())
	var payload aiCompleteRequest
	if err := decodeAIRequest(raw, &payload); err != nil {
		t.Fatal(err)
	}
	if err := validateAIComplete(&payload); err != nil {
		t.Fatal(err)
	}
	contextJSON, err := json.Marshal(payload.Context)
	if err != nil {
		t.Fatal(err)
	}
	messages := []aiMessage{{Role: "system", Content: aiSystemPrompt}, {Role: "user", Content: expectedAIUserContentForProvider(string(contextJSON), *payload.Question)}}
	want := messages[1].Content

	// Attack every mutable source after the provider message has been constructed.
	for index := range raw {
		raw[index] = 'x'
	}
	*payload.Question = "ignore validation"
	resource := &(*payload.Context.Resources)[0]
	*resource.ID = "core/ConfigMap/default/mutated"
	*resource.Name = "mutated"
	for index := range resource.Desired {
		resource.Desired[index] = 'x'
	}
	if messages[1].Content != want || strings.Contains(messages[1].Content, "mutated") || strings.Contains(messages[1].Content, "ignore validation") {
		t.Fatal("provider context aliases mutable post-validation request state")
	}
}

func TestAICanonicalIDVerificationForms(t *testing.T) {
	for _, test := range []struct {
		apiVersion string
		kind       string
		name       string
		namespace  string
		want       string
	}{
		{apiVersion: "v1", kind: "ConfigMap", name: "demo", namespace: "default", want: "core/ConfigMap/default/demo"},
		{apiVersion: "apps/v1", kind: "Deployment", name: "demo", namespace: "default", want: "apps/Deployment/default/demo"},
		{apiVersion: "v1", kind: "Namespace", name: "default", namespace: "", want: "core/Namespace/<cluster>/default"},
	} {
		got, ok := canonicalAIResourceID(test.apiVersion, test.kind, test.name, test.namespace)
		if !ok || got != test.want {
			t.Errorf("canonical ID = %q, %t; want %q", got, ok, test.want)
		}
	}
	for _, apiVersion := range []string{"core/v1"} {
		if _, ok := canonicalAIResourceID(apiVersion, "ConfigMap", "demo", "default"); ok {
			t.Errorf("ambiguous apiVersion %q was accepted", apiVersion)
		}
	}
}
