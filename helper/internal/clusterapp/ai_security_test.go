// SPDX-License-Identifier: AGPL-3.0-only
package clusterapp

import (
	"bytes"
	"crypto/tls"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
)

func TestAICanonicalizesMapOrderAndPreservesJSONNumbers(t *testing.T) {
	captured := make(chan []byte, 1)
	providerServer := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		body, _ := io.ReadAll(request.Body)
		captured <- body
		_, _ = io.WriteString(writer, `{"message":{"role":"assistant","content":"grounded"},"done":true}`)
	}))
	defer providerServer.Close()
	server, testServer, client := newTestServer(t, ServerConfig{})
	installTestAIProvider(t, server, "ollama", "llama-test", "", providerServer.URL, providerServer.Client())
	body := `{"version":1,"jobId":"canonical","operation":"ai.complete","question":"Explain","consent":true,"context":{"resources":[{"id":"core/ConfigMap/default/demo","apiVersion":"v1","kind":"ConfigMap","name":"demo","namespace":"default","labels":{"z":"last","a":"first"},"desired":{"apiVersion":"v1","kind":"ConfigMap","metadata":{"name":"demo","namespace":"default","labels":{"z":"last","a":"first"}},"spec":{"z":1,"2":"two","big":9007199254740993,"10":"ten","a":2},"data":{"z":"last","a":"first"}}}],"telemetry":[]}}`
	response, responseBody := requestJSON(t, client, testServer.URL+"/v1/ai/complete", http.MethodPost, []byte(body), nil)
	if response.StatusCode != http.StatusOK {
		t.Fatalf("canonical completion returned %d: %s", response.StatusCode, responseBody)
	}
	var outbound struct {
		Messages []aiMessage `json:"messages"`
	}
	if err := json.Unmarshal(<-captured, &outbound); err != nil {
		t.Fatal(err)
	}
	contextJSON := `{"resources":[{"id":"core/ConfigMap/default/demo","apiVersion":"v1","kind":"ConfigMap","name":"demo","namespace":"default","labels":{"a":"first","z":"last"},"desired":{"apiVersion":"v1","kind":"ConfigMap","metadata":{"name":"demo","namespace":"default","labels":{"a":"first","z":"last"}},"spec":{"10":"ten","2":"two","a":2,"big":9007199254740993,"z":1},"data":{"a":"first","z":"last"}}}],"telemetry":[]}`
	if len(outbound.Messages) != 2 || outbound.Messages[1].Content != expectedAIUserContent(contextJSON, "Explain") {
		t.Fatalf("context was not independently canonicalized: %+v", outbound.Messages)
	}
}

func TestAIConfiguredKeyNeverRoundTrips(t *testing.T) {
	const key = "OPENAI-KEY-ECHO-CANARY"
	var attempts atomic.Int32
	transport := aiRoundTripFunc(func(request *http.Request) (*http.Response, error) {
		attempts.Add(1)
		return &http.Response{StatusCode: http.StatusOK, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(`{"choices":[{"message":{"role":"assistant","content":"` + key + `"}}]}`))}, nil
	})
	server, testServer, client := newTestServer(t, ServerConfig{})
	installTestAIProvider(t, server, "openai", "gpt-test", key, openAIProductionDestination, &http.Client{Transport: transport})
	body := strings.Replace(validAICompleteBody(), `"question":"What changed?"`, `"question":"What changed? `+key+`"`, 1)
	response, responseBody := requestJSON(t, client, testServer.URL+"/v1/ai/complete", http.MethodPost, []byte(body), nil)
	if response.StatusCode != http.StatusBadRequest || attempts.Load() != 0 || bytes.Contains(responseBody, []byte(key)) {
		t.Fatalf("configured key in browser input was not rejected safely: %d attempts=%d", response.StatusCode, attempts.Load())
	}
	response, responseBody = requestJSON(t, client, testServer.URL+"/v1/ai/complete", http.MethodPost, []byte(validAICompleteBody()), nil)
	if response.StatusCode == http.StatusOK || attempts.Load() != 1 || bytes.Contains(responseBody, []byte(key)) {
		t.Fatalf("provider could echo the configured key: %d attempts=%d body=%s", response.StatusCode, attempts.Load(), responseBody)
	}
}

func TestAINonTransientStatusWithBrokenBodyDoesNotRetry(t *testing.T) {
	for _, status := range []int{http.StatusUnauthorized, http.StatusBadRequest, http.StatusTemporaryRedirect} {
		t.Run(http.StatusText(status), func(t *testing.T) {
			var attempts atomic.Int32
			transport := aiRoundTripFunc(func(request *http.Request) (*http.Response, error) {
				attempts.Add(1)
				return &http.Response{StatusCode: status, Header: make(http.Header), Body: aiBrokenBody{}}, nil
			})
			server, testServer, client := newTestServer(t, ServerConfig{})
			installTestAIProvider(t, server, "ollama", "llama-test", "", ollamaProductionDestination, &http.Client{Transport: transport})
			response, _ := requestJSON(t, client, testServer.URL+"/v1/ai/complete", http.MethodPost, []byte(validAICompleteBody()), nil)
			if response.StatusCode == http.StatusOK || attempts.Load() != 1 {
				t.Fatalf("status %d was retried after a broken body: attempts=%d", status, attempts.Load())
			}
		})
	}
}

func TestAIProductionTransportPolicyCannotBeWeakenedByClient(t *testing.T) {
	provider, err := newAIProvider(aiProviderConfig{ID: "openai", Model: "gpt-test", APIKey: "local-test-key"}, openAIProductionDestination, &http.Client{Transport: &http.Transport{
		Proxy: func(*http.Request) (*url.URL, error) { return nil, nil }, TLSClientConfig: &tls.Config{InsecureSkipVerify: true}, //nolint:gosec // fixture proves the adapter turns this off
	}})
	if err != nil {
		t.Fatal(err)
	}
	client := provider.(*openAIProvider).client
	transport := client.Transport.(*http.Transport)
	if transport.Proxy != nil || transport.TLSClientConfig.InsecureSkipVerify || transport.TLSClientConfig.MinVersion != tls.VersionTLS12 {
		t.Fatal("AI transport permits proxying or disabled TLS verification")
	}
	request, _ := http.NewRequest(http.MethodPost, openAIProductionDestination, nil)
	if err := client.CheckRedirect(request, nil); err != http.ErrUseLastResponse {
		t.Fatal("AI transport permits redirects")
	}
}

func TestAIStatusRejectsDuplicateKeys(t *testing.T) {
	_, testServer, client := newTestServer(t, ServerConfig{})
	response, _ := requestJSON(t, client, testServer.URL+"/v1/ai/status", http.MethodPost, []byte(`{"version":0,"version":1,"operation":"wrong","operation":"ai.status"}`), nil)
	if response.StatusCode != http.StatusBadRequest {
		t.Fatalf("ambiguous AI status returned %d", response.StatusCode)
	}
}

func TestAIQuestionUTF8ByteBoundary(t *testing.T) {
	var attempts atomic.Int32
	providerServer := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		attempts.Add(1)
		_, _ = io.WriteString(writer, `{"message":{"role":"assistant","content":"grounded"},"done":true}`)
	}))
	defer providerServer.Close()
	server, testServer, client := newTestServer(t, ServerConfig{})
	installTestAIProvider(t, server, "ollama", "llama-test", "", providerServer.URL, providerServer.Client())
	for _, test := range []struct {
		length int
		want   int
	}{{length: 2048, want: http.StatusOK}, {length: 2049, want: http.StatusBadRequest}} {
		body := mutateAIComplete(t, func(payload map[string]any) { payload["question"] = strings.Repeat("?", test.length) })
		response, _ := requestJSON(t, client, testServer.URL+"/v1/ai/complete", http.MethodPost, []byte(body), nil)
		if response.StatusCode != test.want {
			t.Fatalf("question length %d returned %d, want %d", test.length, response.StatusCode, test.want)
		}
	}
	if attempts.Load() != 1 {
		t.Fatalf("byte boundary caused %d provider calls, want one", attempts.Load())
	}
}

func TestAIPreflightAndOllamaStatus(t *testing.T) {
	_, testServer, client := newTestServer(t, ServerConfig{})
	for _, route := range []string{"/v1/ai/status", "/v1/ai/complete"} {
		response, body := preflight(t, client, testServer.URL+route, nil)
		if response.StatusCode != http.StatusNoContent || len(body) != 0 {
			t.Fatalf("AI preflight for %s returned %d", route, response.StatusCode)
		}
	}
	t.Setenv("K8SCNVS_AI_PROVIDER", "ollama")
	t.Setenv("K8SCNVS_AI_MODEL", "llama-test")
	t.Setenv("K8SCNVS_AI_API_KEY", "")
	_, testServer, client = newTestServer(t, ServerConfig{})
	response, body := requestJSON(t, client, testServer.URL+"/v1/ai/status", http.MethodPost, []byte(`{"version":1,"operation":"ai.status"}`), nil)
	if response.StatusCode != http.StatusOK || !bytes.Contains(body, []byte(`"destination":"http://127.0.0.1:11434"`)) || !bytes.Contains(body, []byte(`"processing":"local"`)) || !bytes.Contains(body, []byte(`"verification":"not-verified"`)) {
		t.Fatalf("Ollama status is incorrect: %d %s", response.StatusCode, body)
	}
}
