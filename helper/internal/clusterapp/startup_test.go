// SPDX-License-Identifier: AGPL-3.0-only
package clusterapp

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestGenerateSessionTokenHas256BitsAndRotates(t *testing.T) {
	first, err := generateSessionToken()
	if err != nil {
		t.Fatal(err)
	}
	second, err := generateSessionToken()
	if err != nil {
		t.Fatal(err)
	}
	decoded, err := base64.RawURLEncoding.DecodeString(first)
	if err != nil || len(decoded) != 32 || first == second {
		t.Fatal("session token is not a rotating 256-bit base64url value")
	}
}

func TestStartHelperWritesPrivatePairingWithoutSecretLogs(t *testing.T) {
	sessionPath := filepath.Join(t.TempDir(), "session.json")
	var output bytes.Buffer
	running, err := startHelper(testOrigin, sessionPath, 0, &output)
	if err != nil {
		t.Fatal(err)
	}
	defer running.Close()
	content, err := os.ReadFile(sessionPath)
	if err != nil {
		t.Fatal(err)
	}
	var session Session
	if err := json.Unmarshal(content, &session); err != nil {
		t.Fatal(err)
	}
	parsed, err := url.Parse(session.URL)
	if err != nil || session.Origin != testOrigin || parsed.Scheme != "http" || parsed.Hostname() != "127.0.0.1" || parsed.Port() == "" || parsed.Path != "" {
		t.Fatal("session pairing is not exact literal loopback")
	}
	if strings.Contains(output.String(), session.SessionToken) || strings.Contains(output.String(), sessionPath) || !strings.Contains(output.String(), "listening") {
		t.Fatal("startup logged a token or host credential path")
	}
	if running.server.ReadTimeout != 15*time.Second || running.server.WriteTimeout != 15*time.Second || running.server.ReadHeaderTimeout != 5*time.Second {
		t.Fatal("active HTTP server timeouts are missing")
	}

	request, _ := http.NewRequest(http.MethodPost, session.URL+"/v1/health", strings.NewReader(`{"version":1}`))
	request.Header.Set("Origin", testOrigin)
	request.Header.Set("X-K8scnvs-Session", session.SessionToken)
	request.Header.Set("Content-Type", "application/json")
	response, err := (&http.Client{Transport: &http.Transport{}}).Do(request)
	if err != nil {
		t.Fatal(err)
	}
	body, err := io.ReadAll(response.Body)
	_ = response.Body.Close()
	if err != nil || response.StatusCode != http.StatusOK || !strings.Contains(string(body), "ok") {
		t.Fatal("paired cluster helper health check failed")
	}
}

func TestStartupRejectsInvalidOptionsAndWorkerMode(t *testing.T) {
	for _, test := range []struct {
		origin string
		path   string
		port   int
	}{
		{origin: "", path: "session.json"},
		{origin: "null", path: "session.json"},
		{origin: "https://app.example/path", path: "session.json"},
		{origin: testOrigin, path: ""},
		{origin: testOrigin, path: "session.json", port: -1},
		{origin: testOrigin, path: "session.json", port: 65536},
	} {
		if _, err := startHelper(test.origin, test.path, test.port, io.Discard); err == nil {
			t.Fatal("invalid cluster startup options were accepted")
		}
	}
	var stdout, stderr bytes.Buffer
	if code := Main([]string{"render-worker"}, &stdout, &stderr); code == 0 {
		t.Fatal("M5 render worker mode was started by the cluster executable")
	}
}

func TestStartHelperRejectsInvalidTelemetryDestinations(t *testing.T) {
	sessionPath := filepath.Join(t.TempDir(), "session.json")
	if running, err := startHelperWithTelemetry(testOrigin, sessionPath, 0, "http://localhost:9090", "", io.Discard); err == nil {
		_ = running.Close()
		t.Fatal("DNS telemetry destination was accepted")
	}
	if _, err := os.Stat(sessionPath); !os.IsNotExist(err) {
		t.Fatal("failed startup wrote a session pairing")
	}
}

func TestMainExposesOnlyClusterStartupFlags(t *testing.T) {
	var stdout, stderr bytes.Buffer
	if code := Main([]string{"--help"}, &stdout, &stderr); code != 0 {
		t.Fatalf("help returned %d", code)
	}
	help := stderr.String()
	for _, flag := range []string{"-origin", "-session-file", "-port", "-telemetry-prometheus-url", "-telemetry-opentelemetry-url"} {
		if !strings.Contains(help, flag) {
			t.Fatalf("startup flag %s missing", flag)
		}
	}
	if strings.Contains(help, "render") || strings.Contains(help, "helm") || strings.Contains(help, "kustomize") {
		t.Fatal("cluster startup exposes M5 rendering options")
	}
}
