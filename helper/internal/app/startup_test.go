// SPDX-License-Identifier: AGPL-3.0-only
package app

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
	if err != nil || len(decoded) != 32 {
		t.Fatalf("token is not 256-bit base64url: length=%d err=%v", len(decoded), err)
	}
	if first == second {
		t.Fatal("session token did not rotate")
	}
}

func TestStartHelperPairsWithoutLoggingSecrets(t *testing.T) {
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
	if session.Origin != testOrigin || len(session.SessionToken) < 32 {
		t.Fatalf("invalid session pairing content: origin=%q tokenLength=%d", session.Origin, len(session.SessionToken))
	}
	parsed, err := url.Parse(session.URL)
	if err != nil || parsed.Scheme != "http" || parsed.Hostname() != "127.0.0.1" || parsed.Port() == "" || parsed.Path != "" {
		t.Fatalf("session URL is not literal loopback with an actual port: %q", session.URL)
	}
	if strings.Contains(output.String(), session.SessionToken) || strings.Contains(output.String(), sessionPath) || !strings.Contains(output.String(), "listening") {
		t.Fatalf("startup output leaked a secret/host path or omitted concise readiness")
	}
	request, _ := http.NewRequest(http.MethodPost, session.URL+"/v1/health", strings.NewReader(`{"version":1}`))
	request.Header.Set("Origin", testOrigin)
	request.Header.Set("X-K8scnvs-Session", session.SessionToken)
	request.Header.Set("Content-Type", "application/json")
	client := &http.Client{Transport: &http.Transport{}}
	response, err := client.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	body, err := io.ReadAll(response.Body)
	_ = response.Body.Close()
	if err != nil || response.StatusCode != http.StatusOK || !strings.Contains(string(body), "ok") {
		t.Fatalf("paired health check failed: status=%d err=%v", response.StatusCode, err)
	}
}

func TestStartupRejectsInvalidOperatorOptions(t *testing.T) {
	for _, test := range []struct {
		origin string
		path   string
		port   int
	}{
		{origin: "", path: "session.json", port: 0},
		{origin: "null", path: "session.json", port: 0},
		{origin: "https://app.example/path", path: "session.json", port: 0},
		{origin: testOrigin, path: "", port: 0},
		{origin: testOrigin, path: "session.json", port: -1},
		{origin: testOrigin, path: "session.json", port: 65536},
	} {
		if _, err := startHelper(test.origin, test.path, test.port, io.Discard); err == nil {
			t.Fatalf("invalid startup options accepted: origin=%q pathPresent=%t port=%d", test.origin, test.path != "", test.port)
		}
	}
}

func TestRunningHelperShutdownIsPrompt(t *testing.T) {
	running, err := startHelper(testOrigin, filepath.Join(t.TempDir(), "session.json"), 0, io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	closed := make(chan error, 1)
	go func() { closed <- running.Close() }()
	select {
	case err := <-closed:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(time.Second):
		t.Fatal("helper shutdown did not complete")
	}
}
