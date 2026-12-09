// SPDX-License-Identifier: AGPL-3.0-only
package cluster

import (
	"context"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"

	"k8s.io/client-go/tools/clientcmd"
	clientcmdapi "k8s.io/client-go/tools/clientcmd/api"
)

func TestCollectPreservesObservedObjectAndRemovesManagedFields(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(fakeAPIHandler("", nil)))
	defer server.Close()
	raw := kubeconfigForTLSServer(t, server, "observed-token")

	result, err := Collect(context.Background(), raw, "selected", "")
	if err != nil {
		t.Fatalf("Collect returned %s: %s", err.Code, err.Message)
	}
	if len(result.Resources) != 1 {
		t.Fatalf("got %d resources, want one", len(result.Resources))
	}
	resource := result.Resources[0]
	if resource.ID != "core/ConfigMap/default/demo" || resource.APIVersion != "v1" || resource.Kind != "ConfigMap" {
		t.Fatalf("unexpected observed identity: %+v", resource)
	}
	if resource.UID != "7e3e2e6f-4dd4-4bd4-a59c-82ee12999a90" || resource.ResourceVersion != "17" || resource.Generation != 3 {
		t.Fatalf("server metadata was invented or lost: %+v", resource)
	}
	if resource.Source != "cluster" || resource.Context != "selected" || resource.ObservedAt == "" {
		t.Fatalf("observation provenance missing: %+v", resource)
	}
	var object map[string]any
	if unmarshalErr := json.Unmarshal(resource.Raw, &object); unmarshalErr != nil {
		t.Fatal(unmarshalErr)
	}
	metadata := object["metadata"].(map[string]any)
	if _, found := metadata["managedFields"]; found {
		t.Fatal("managedFields were returned")
	}
	if object["data"].(map[string]any)["visible"] != "actual-server-value" {
		t.Fatal("actual object data was not preserved")
	}
	if result.Provenance.Context != "selected" || result.Provenance.ServerVersion != "v1.37.0" || result.Provenance.ObservedAt == "" || result.Provenance.CollectionStartedAt == "" || result.Provenance.CollectionCompletedAt == "" {
		t.Fatalf("collection provenance incomplete: %+v", result.Provenance)
	}
	if result.Provenance.ResourceVersions["v1/configmaps"] != "42" {
		t.Fatalf("list resourceVersion provenance missing or invented: %+v", result.Provenance.ResourceVersions)
	}
	if result.Warnings == nil {
		t.Fatal("warnings must be an empty JSON array, not null")
	}
}

func TestTLSVerificationIsMandatoryAndErrorsAreSanitized(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(fakeAPIHandler("", nil)))
	defer server.Close()
	const token = "TLS-CREDENTIAL-CANARY-8ae1"
	config := kubeconfigForTLSServer(t, server, token)
	parsed, loadErr := clientcmd.Load([]byte(config))
	if loadErr != nil {
		t.Fatal(loadErr)
	}
	parsed.Clusters["cluster"].CertificateAuthorityData = nil
	raw := writeConfig(t, parsed)

	result, err := Collect(context.Background(), raw, "selected", "")
	if err == nil || result != nil {
		t.Fatal("a certificate signed by an unknown authority was accepted")
	}
	if strings.Contains(err.Message, token) || strings.Contains(err.Message, server.URL) || strings.Contains(err.Message, "certificate") {
		t.Fatalf("raw transport details escaped: %s", err.Message)
	}
}

func TestRedirectsAreRejectedBeforeCredentialForwarding(t *testing.T) {
	var redirectedHits atomic.Int32
	var redirectedAuth atomic.Value
	redirected := httptest.NewTLSServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		redirectedHits.Add(1)
		redirectedAuth.Store(request.Header.Get("Authorization"))
		writer.WriteHeader(http.StatusOK)
	}))
	defer redirected.Close()

	server := httptest.NewTLSServer(http.HandlerFunc(fakeAPIHandler(redirected.URL, nil)))
	defer server.Close()
	const token = "REDIRECT-CREDENTIAL-CANARY-71c2"
	raw := kubeconfigForTLSServer(t, server, token)
	result, err := Collect(context.Background(), raw, "selected", "")
	if err == nil || result != nil {
		t.Fatal("API redirect was followed")
	}
	if redirectedHits.Load() != 0 {
		t.Fatalf("redirect destination received %d requests with authorization %q", redirectedHits.Load(), redirectedAuth.Load())
	}
	if strings.Contains(err.Message, token) || strings.Contains(err.Message, server.URL) || strings.Contains(err.Message, redirected.URL) {
		t.Fatal("redirect error exposed a credential or server URL")
	}
}

func TestCollectionStopsAtFiveHundredObjects(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(fakeAPIHandler("", func(writer http.ResponseWriter, request *http.Request) bool {
		if request.URL.Path != "/api/v1/namespaces/default/configmaps" {
			return false
		}
		items := make([]map[string]any, 501)
		for index := range items {
			items[index] = map[string]any{
				"apiVersion": "v1", "kind": "ConfigMap",
				"metadata": map[string]any{"name": fmt.Sprintf("item-%03d", index), "namespace": "default", "uid": fmt.Sprintf("uid-%03d", index), "resourceVersion": "1"},
			}
		}
		writeTestJSON(t, writer, map[string]any{"apiVersion": "v1", "kind": "ConfigMapList", "metadata": map[string]any{"resourceVersion": "1"}, "items": items})
		return true
	})))
	defer server.Close()

	result, err := Collect(context.Background(), kubeconfigForTLSServer(t, server, "token"), "selected", "")
	if err != nil {
		t.Fatalf("Collect returned %s: %s", err.Code, err.Message)
	}
	if len(result.Resources) != 500 {
		t.Fatalf("collected %d objects, want cap of 500", len(result.Resources))
	}
	foundLimitWarning := false
	for _, warning := range result.Warnings {
		foundLimitWarning = foundLimitWarning || warning.Code == "OBJECT_LIMIT"
	}
	if !foundLimitWarning {
		t.Fatal("object cap was not reported")
	}
}

func TestTransportResponseBodyCap(t *testing.T) {
	body := &boundedBody{body: io.NopCloser(strings.NewReader(strings.Repeat("x", maxAPIResponseBytes+1))), remaining: maxAPIResponseBytes}
	_, err := io.ReadAll(body)
	if !errors.Is(err, errResponseTooLarge) {
		t.Fatal("an API response larger than 8 MiB was not rejected")
	}
}

func TestTransportRejectsUnsafeMethodsPathsAndImpersonationBeforeNetwork(t *testing.T) {
	serverURL, err := url.Parse("https://127.0.0.1:6443")
	if err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct {
		method string
		target string
		header string
	}{
		{method: http.MethodGet, target: "https://127.0.0.1:6443/api/v1/secrets"},
		{method: http.MethodGet, target: "https://127.0.0.1:6443/api/v1/namespaces/default/secrets"},
		{method: http.MethodGet, target: "https://127.0.0.1:6443/api/v1/namespaces/default/pods/demo/exec"},
		{method: http.MethodGet, target: "https://127.0.0.1:6443/api/v1/namespaces/default/pods/demo/log"},
		{method: http.MethodGet, target: "https://127.0.0.1:6443/api/v1/namespaces/default/pods/demo/portforward"},
		{method: http.MethodPost, target: "https://127.0.0.1:6443/api/v1/namespaces/default/configmaps"},
		{method: http.MethodGet, target: "https://other.example/api/v1/configmaps"},
		{method: http.MethodGet, target: "https://127.0.0.1:6443/api/v1/configmaps", header: "Impersonate-User"},
	} {
		calls := 0
		base := roundTripperFunc(func(*http.Request) (*http.Response, error) {
			calls++
			return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader("{}"))}, nil
		})
		transport := &readOnlyTransport{base: base, serverURL: serverURL}
		request := httptest.NewRequest(test.method, test.target, nil)
		if test.header != "" {
			request.Header.Set(test.header, "other-user")
		}
		response, roundTripErr := transport.RoundTrip(request)
		if response != nil {
			_ = response.Body.Close()
		}
		if roundTripErr == nil || calls != 0 {
			t.Fatalf("unsafe request reached the network: method=%s path=%s calls=%d", test.method, request.URL.Path, calls)
		}
	}
}

type roundTripperFunc func(*http.Request) (*http.Response, error)

func (function roundTripperFunc) RoundTrip(request *http.Request) (*http.Response, error) {
	return function(request)
}

func fakeAPIHandler(redirectTarget string, override func(http.ResponseWriter, *http.Request) bool) http.HandlerFunc {
	return func(writer http.ResponseWriter, request *http.Request) {
		if override != nil && override(writer, request) {
			return
		}
		writer.Header().Set("Content-Type", "application/json")
		switch request.URL.Path {
		case "/version":
			_, _ = writer.Write([]byte(`{"major":"1","minor":"37","gitVersion":"v1.37.0"}`))
		case "/api":
			if redirectTarget != "" {
				http.Redirect(writer, request, redirectedTargetURL(redirectTarget, request), http.StatusTemporaryRedirect)
				return
			}
			_, _ = writer.Write([]byte(`{"kind":"APIVersions","apiVersion":"v1","versions":["v1"],"serverAddressByClientCIDRs":[]}`))
		case "/apis":
			_, _ = writer.Write([]byte(`{"kind":"APIGroupList","apiVersion":"v1","groups":[]}`))
		case "/api/v1":
			_, _ = writer.Write([]byte(`{"kind":"APIResourceList","apiVersion":"v1","groupVersion":"v1","resources":[{"name":"configmaps","singularName":"configmap","namespaced":true,"kind":"ConfigMap","verbs":["get","list"]}]}`))
		case "/api/v1/namespaces/default/configmaps":
			_, _ = writer.Write([]byte(`{"apiVersion":"v1","kind":"ConfigMapList","metadata":{"resourceVersion":"42"},"items":[{"apiVersion":"v1","kind":"ConfigMap","metadata":{"name":"demo","namespace":"default","uid":"7e3e2e6f-4dd4-4bd4-a59c-82ee12999a90","resourceVersion":"17","generation":3,"managedFields":[{"manager":"kubectl"}]},"data":{"visible":"actual-server-value"}}]}`))
		default:
			writer.WriteHeader(http.StatusNotFound)
			_, _ = writer.Write([]byte(`{"kind":"Status","apiVersion":"v1","status":"Failure","reason":"NotFound","code":404}`))
		}
	}
}

func redirectedTargetURL(base string, request *http.Request) string {
	return base + request.URL.RequestURI()
}

func kubeconfigForTLSServer(t *testing.T, server *httptest.Server, token string) string {
	t.Helper()
	certificate, err := x509.ParseCertificate(server.TLS.Certificates[0].Certificate[0])
	if err != nil {
		t.Fatal(err)
	}
	config := clientcmdapi.NewConfig()
	config.Clusters["cluster"] = &clientcmdapi.Cluster{
		Server:                   server.URL,
		CertificateAuthorityData: pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: certificate.Raw}),
	}
	config.AuthInfos["user"] = &clientcmdapi.AuthInfo{Token: token}
	config.Contexts["selected"] = &clientcmdapi.Context{Cluster: "cluster", AuthInfo: "user", Namespace: "default"}
	config.CurrentContext = "selected"
	return writeConfig(t, config)
}

func writeTestJSON(t *testing.T, writer http.ResponseWriter, value any) {
	t.Helper()
	writer.Header().Set("Content-Type", "application/json")
	if err := json.NewEncoder(writer).Encode(value); err != nil {
		t.Errorf("write test response: %v", err)
	}
}
