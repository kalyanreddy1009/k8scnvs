// SPDX-License-Identifier: AGPL-3.0-only
package app

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io/fs"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"

	"sigs.k8s.io/kustomize/kyaml/kio"
)

func TestHelmOfficialGoldenValuesDependencyAndCapabilities(t *testing.T) {
	req := fixtureEnvelope(t, "testdata/helm-values", helmRenderOperation, "chart")
	req.Helm.ReleaseName = "release"
	req.Helm.Namespace = "test-ns"
	req.Helm.KubeVersion = "1.31.0"
	req.Helm.APIVersions = []string{"example.com/v1/Capability"}
	req.Helm.ValuesFiles = []string{"values-one.yaml", "values-two.yaml"}

	got, err := renderRequest(context.Background(), req)
	if err != nil {
		t.Fatalf("official Helm render failed: %+v", err)
	}
	assertGoldenDocuments(t, got.Documents, "testdata/helm-values/cli-golden.yaml")
	if got.Provenance != (Provenance{Tool: "helm", Version: "v3.20.0", Rendered: true}) {
		t.Fatalf("unexpected provenance: %+v", got.Provenance)
	}
	if len(got.Warnings) != 1 || got.Warnings[0].Code != "REMOTE_DEPENDENCY_NOT_DOWNLOADED" {
		t.Fatalf("vendored remote dependency warning missing: %+v", got.Warnings)
	}
	if !strings.Contains(got.Warnings[0].Message, "vendored") || !strings.Contains(got.Warnings[0].Message, "no network") {
		t.Fatalf("warning does not explain offline vendored rendering: %+v", got.Warnings[0])
	}
	if got.Documents[0].FileName != "demo/charts/child/templates/configmap.yaml" || got.Documents[1].FileName != "demo/templates/deployment.yaml" {
		t.Fatalf("Helm source file names not retained: %+v", got.Documents)
	}
}

func TestKustomizeOfficialGoldenOverlay(t *testing.T) {
	req := fixtureEnvelope(t, "testdata/kustomize-overlay", kustomizeRenderOperation, "overlay")
	got, err := renderRequest(context.Background(), req)
	if err != nil {
		t.Fatalf("official Kustomize render failed: %+v", err)
	}
	assertGoldenDocuments(t, got.Documents, "testdata/kustomize-overlay/cli-golden.yaml")
	if got.Provenance != (Provenance{Tool: "kustomize", Version: "v5.8.3", Rendered: true}) {
		t.Fatalf("unexpected provenance: %+v", got.Provenance)
	}
	joined := joinDocumentSources(got.Documents)
	for _, expected := range []string{"replicas: 5", "namespace: staging", "registry.example/web:2.0", "mode: overlay", "app.kubernetes.io/part-of: demo"} {
		if !strings.Contains(joined, expected) {
			t.Errorf("final transformed output lacks %q", expected)
		}
	}
	if strings.Contains(joined, "mode: base") {
		t.Fatal("base configMap value was not overridden")
	}
}

func TestStandardKustomizeOverlaysRenderFourResources(t *testing.T) {
	for _, test := range []struct {
		overlay     string
		replicas    string
		mode        string
		environment string
		image       string
	}{
		{overlay: "staging", replicas: "replicas: 1", mode: "mode: staging", environment: "environment: staging", image: "image: nginx:1.27"},
		{overlay: "production", replicas: "replicas: 4", mode: "mode: production", environment: "environment: production", image: "image: nginx:1.28"},
	} {
		t.Run(test.overlay, func(t *testing.T) {
			req := fixtureEnvelope(t, "testdata/kustomize", kustomizeRenderOperation, "overlays/"+test.overlay)
			got, err := renderRequest(context.Background(), req)
			if err != nil {
				t.Fatalf("standard overlay render failed: %+v", err)
			}
			if len(got.Documents) != 4 {
				t.Fatalf("rendered %d resources, want four", len(got.Documents))
			}
			source := joinDocumentSources(got.Documents)
			for _, expected := range []string{test.replicas, test.mode, test.environment, test.image,
				"kind: Deployment", "kind: Service", "kind: ConfigMap", "kind: Secret", "app-config-", "app-secret-"} {
				if !strings.Contains(source, expected) {
					t.Errorf("final overlay lacks %q", expected)
				}
			}
			if count := strings.Count(source, "namespace: boutique"); count != 4 {
				t.Errorf("namespace transformation appears %d times, want four", count)
			}
			if strings.Contains(source, "kustomize-secret-canary-never-display") || !strings.Contains(source, "••••••") {
				t.Fatal("generated Secret was not redacted")
			}
		})
	}
}

func TestKustomizeRejectsEscapesInEveryFileBearingReference(t *testing.T) {
	tests := []struct {
		name   string
		source string
	}{
		{"resources", "resources: [../../../base]\n"},
		{"bases", "bases: [../../../base]\n"},
		{"components", "components: [../../../component]\n"},
		{"patches", "patches:\n  - path: ../../../patch.yaml\n"},
		{"patchesStrategicMerge", "patchesStrategicMerge: [../../../patch.yaml]\n"},
		{"patchesJson6902", "patchesJson6902:\n  - path: ../../../patch.yaml\n    target:\n      kind: Deployment\n      name: web\n"},
		{"crds", "crds: [../../../crd.yaml]\n"},
		{"configurations", "configurations: [../../../config.yaml]\n"},
		{"openapi path", "openapi:\n  path: ../../../schema.json\n"},
		{"configMapGenerator files key prefix", "configMapGenerator:\n  - name: app\n    files:\n      - token=../../../secret.properties\n"},
		{"configMapGenerator envs", "configMapGenerator:\n  - name: app\n    envs:\n      - ../../../app.env\n"},
		{"secretGenerator files key prefix", "secretGenerator:\n  - name: app\n    files:\n      - token=../../../secret.properties\n"},
		{"secretGenerator envs", "secretGenerator:\n  - name: app\n    envs:\n      - ../../../app.env\n"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			req := Envelope{Version: 1, JobID: "escape", Operation: kustomizeRenderOperation,
				Files:     []VirtualFile{{Path: "overlays/staging/kustomization.yaml", Source: test.source}},
				Kustomize: &KustomizeOptions{Root: "overlays/staging"}}
			got, err := renderRequest(context.Background(), req)
			if got != nil {
				t.Fatal("escaping reference returned rendered output")
			}
			assertErrorCode(t, err, "INVALID_PATH")
		})
	}
}

func TestKustomizeRejectsAbsoluteBackslashAndRemoteReferences(t *testing.T) {
	for _, test := range []struct {
		name      string
		reference string
		code      string
	}{
		{name: "absolute", reference: "/etc/passwd", code: "INVALID_PATH"},
		{name: "drive", reference: "C:/outside", code: "INVALID_PATH"},
		{name: "drive relative", reference: "C:outside", code: "INVALID_PATH"},
		{name: "UNC", reference: `\\server\share`, code: "INVALID_PATH"},
		{name: "backslash", reference: `..\..\outside`, code: "INVALID_PATH"},
		{name: "HTTP", reference: "https://example.invalid/base", code: "REMOTE_CONTENT_NOT_DOWNLOADED"},
		{name: "git scheme", reference: "git::https://example.invalid/repo", code: "REMOTE_CONTENT_NOT_DOWNLOADED"},
		{name: "scp git", reference: "git@github.com:org/repo", code: "REMOTE_CONTENT_NOT_DOWNLOADED"},
		{name: "github shorthand", reference: "github.com/org/repo", code: "REMOTE_CONTENT_NOT_DOWNLOADED"},
		{name: "file scheme", reference: "file:///etc/passwd", code: "REMOTE_CONTENT_NOT_DOWNLOADED"},
	} {
		t.Run(test.name, func(t *testing.T) {
			req := Envelope{Version: 1, JobID: "reference", Operation: kustomizeRenderOperation,
				Files:     []VirtualFile{{Path: "overlays/staging/kustomization.yaml", Source: fmt.Sprintf("resources: [%s]\n", test.reference)}},
				Kustomize: &KustomizeOptions{Root: "overlays/staging"}}
			got, err := renderRequest(context.Background(), req)
			if got != nil {
				t.Fatal("hostile reference returned rendered output")
			}
			assertErrorCode(t, err, test.code)
		})
	}
}

func TestKustomizeExternalJobFilesCannotBeRead(t *testing.T) {
	for _, test := range []struct {
		name   string
		format string
	}{
		{name: "resources", format: "resources: [%s]\n"},
		{name: "configMapGenerator envs", format: "configMapGenerator:\n  - name: app\n    envs:\n      - %s\n"},
		{name: "secretGenerator envs", format: "secretGenerator:\n  - name: app\n    envs:\n      - %s\n"},
		{name: "secretGenerator files key prefix", format: "secretGenerator:\n  - name: app\n    files:\n      - token=%s\n"},
	} {
		t.Run(test.name, func(t *testing.T) {
			const canary = "EXTERNAL-JOB-FILE-CANARY"
			outside, err := os.CreateTemp(os.TempDir(), "render-kustomize-outside-*.yaml")
			if err != nil {
				t.Fatal(err)
			}
			outsideName := outside.Name()
			defer os.Remove(outsideName)
			if _, err := outside.WriteString("apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: outside\ndata:\n  secret: " + canary + "\n"); err != nil {
				_ = outside.Close()
				t.Fatal(err)
			}
			if err := outside.Close(); err != nil {
				t.Fatal(err)
			}
			reference := "../../../" + filepath.Base(outsideName)
			req := Envelope{Version: 1, JobID: "outside", Operation: kustomizeRenderOperation,
				Files:     []VirtualFile{{Path: "overlays/staging/kustomization.yaml", Source: fmt.Sprintf(test.format, reference)}},
				Kustomize: &KustomizeOptions{Root: "overlays/staging"}}
			got, renderErr := renderRequest(context.Background(), req)
			if got != nil {
				t.Fatal("external job file was rendered")
			}
			assertErrorCode(t, renderErr, "INVALID_PATH")
			if strings.Contains(renderErr.Message, canary) {
				t.Fatal("external job file contents leaked")
			}
		})
	}
}

func TestKustomizeGeneratorRemoteEnvCanary(t *testing.T) {
	disableHelperNetwork()
	var canaryCalls atomic.Int32
	canary := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		canaryCalls.Add(1)
	}))
	defer canary.Close()
	req := Envelope{Version: 1, JobID: "remote-env", Operation: kustomizeRenderOperation,
		Files:     []VirtualFile{{Path: "kustomization.yaml", Source: "configMapGenerator:\n  - name: app\n    envs:\n      - " + canary.URL + "/app.env\n"}},
		Kustomize: &KustomizeOptions{Root: "."}}
	got, err := renderRequest(context.Background(), req)
	if got != nil {
		t.Fatal("remote generator env returned output")
	}
	assertErrorCode(t, err, "REMOTE_CONTENT_NOT_DOWNLOADED")
	if canaryCalls.Load() != 0 {
		t.Fatal("remote generator env made an HTTP request")
	}
}

func TestKustomizeInlinePatchIsNotAFileReference(t *testing.T) {
	files := []VirtualFile{{Path: "overlays/staging/kustomization.yaml", Source: `patches:
  - patch: |-
      apiVersion: apps/v1
      kind: Deployment
      metadata:
        name: storefront
        annotations:
          example: https://example.invalid/not-a-fetch
          path: ../../../not-a-file
patchesStrategicMerge:
  - |
    apiVersion: v1
    kind: Service
    metadata:
      name: storefront
      annotations:
        example: https://example.invalid/still-inline
`}}
	if err := preflightKustomize(files); err != nil {
		t.Fatalf("inline patch YAML was treated as a file or URL: %+v", err)
	}
}

func TestHelmValuesFilesAreRelativeToChartRoot(t *testing.T) {
	req := helmRequest([]VirtualFile{
		{Path: "storefront/Chart.yaml", Source: "apiVersion: v2\nname: storefront\nversion: 0.1.0\n"},
		{Path: "storefront/templates/configmap.yaml", Source: "apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: storefront\ndata:\n  mode: {{ .Values.mode | quote }}\n"},
		{Path: "storefront/values-production.yaml", Source: "mode: production\n"},
	})
	req.Helm.Root = "storefront"
	req.Helm.ValuesFiles = []string{"values-production.yaml"}
	got, err := renderRequest(context.Background(), req)
	if err != nil {
		t.Fatalf("chart-root-relative values file was not loaded: %+v", err)
	}
	if len(got.Documents) != 1 || !strings.Contains(got.Documents[0].Source, `mode: "production"`) {
		t.Fatalf("production values override missing: %+v", got)
	}
}

func TestHelmRemoteDependencyAbsentFailsWithoutNetwork(t *testing.T) {
	disableHelperNetwork()
	var canaryCalls atomic.Int32
	canary := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		canaryCalls.Add(1)
	}))
	defer canary.Close()

	req := fixtureEnvelope(t, "testdata/helm-values", helmRenderOperation, "chart")
	req.Files = removeFixturePrefix(req.Files, "chart/charts/")
	for i := range req.Files {
		if req.Files[i].Path == "chart/Chart.yaml" {
			req.Files[i].Source = strings.Replace(req.Files[i].Source, "https://example.invalid/charts", canary.URL, 1)
		}
	}
	got, err := renderRequest(context.Background(), req)
	if got != nil {
		t.Fatalf("missing remote dependency produced fake documents: %+v", got)
	}
	assertErrorCode(t, err, "REMOTE_DEPENDENCY_NOT_DOWNLOADED")
	if !strings.Contains(err.Message, "not downloaded") {
		t.Fatalf("unclear remote dependency error: %+v", err)
	}
	if calls := canaryCalls.Load(); calls != 0 {
		t.Fatalf("remote dependency made %d HTTP requests", calls)
	}
}

func TestHelmContainedFileDependencyAndEscape(t *testing.T) {
	req := fixtureEnvelope(t, "testdata/helm-values", helmRenderOperation, "chart")
	for i := range req.Files {
		req.Files[i].Path = strings.Replace(req.Files[i].Path, "chart/charts/child/", "chart/local/child/", 1)
		if req.Files[i].Path == "chart/Chart.yaml" {
			req.Files[i].Source = strings.Replace(req.Files[i].Source, "https://example.invalid/charts", "file://local/child", 1)
		}
	}
	got, err := renderRequest(context.Background(), req)
	if err != nil {
		t.Fatalf("contained file dependency rejected: %+v", err)
	}
	if len(got.Warnings) != 0 || !strings.Contains(joinDocumentSources(got.Documents), "source: vendored") {
		t.Fatalf("contained local dependency was not rendered locally: %+v", got)
	}

	for i := range req.Files {
		if req.Files[i].Path == "chart/Chart.yaml" {
			req.Files[i].Source = strings.Replace(req.Files[i].Source, "file://local/child", "file://../outside", 1)
		}
	}
	got, err = renderRequest(context.Background(), req)
	if got != nil {
		t.Fatal("escaping file dependency returned output")
	}
	assertErrorCode(t, err, "INVALID_DEPENDENCY")
}

func TestKustomizeRemoteContentHTTPCanary(t *testing.T) {
	disableHelperNetwork()
	var canaryCalls atomic.Int32
	canary := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		canaryCalls.Add(1)
		_, _ = w.Write([]byte("apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: remote\n"))
	}))
	defer canary.Close()

	req := fixtureEnvelope(t, "testdata/kustomize-overlay", kustomizeRenderOperation, "overlay")
	for i := range req.Files {
		if req.Files[i].Path == "overlay/kustomization.yaml" {
			req.Files[i].Source = strings.Replace(req.Files[i].Source, "../base", canary.URL+"/base", 1)
		}
	}
	got, err := renderRequest(context.Background(), req)
	if got != nil {
		t.Fatalf("remote Kustomize content produced fake documents: %+v", got)
	}
	assertErrorCode(t, err, "REMOTE_CONTENT_NOT_DOWNLOADED")
	if !strings.Contains(err.Message, "not downloaded") {
		t.Fatalf("unclear remote content error: %+v", err)
	}
	if calls := canaryCalls.Load(); calls != 0 {
		t.Fatalf("Kustomize remote base made %d HTTP requests", calls)
	}
}

func TestKustomizeRejectsHelmAndPluginExecution(t *testing.T) {
	for _, test := range []struct {
		name   string
		source string
		code   string
	}{
		{"helm", "helmCharts:\n  - name: demo\n    repo: https://example.invalid\n    version: 1.0.0\n", "HELM_INFLATION_DISABLED"},
		{"exec generator", "generators:\n  - plugin.yaml\n", "PLUGINS_DISABLED"},
		{"function transformer", "transformers:\n  - plugin.yaml\n", "PLUGINS_DISABLED"},
	} {
		t.Run(test.name, func(t *testing.T) {
			req := Envelope{Version: 1, JobID: "job", Operation: kustomizeRenderOperation,
				Files: []VirtualFile{{Path: "kustomization.yaml", Source: test.source}}, Kustomize: &KustomizeOptions{Root: "."}}
			got, err := renderRequest(context.Background(), req)
			if got != nil {
				t.Fatal("disabled Kustomize feature returned output")
			}
			assertErrorCode(t, err, test.code)
		})
	}
}

func TestSecretValuesAndManifestAnnotationsAreFailClosed(t *testing.T) {
	const canary = "SECRET-CANARY-7e6a366a"
	req := helmRequest([]VirtualFile{
		{Path: "chart/Chart.yaml", Source: "apiVersion: v2\nname: demo\nversion: 0.1.0\n"},
		{Path: "chart/templates/secret.yaml", Source: `apiVersion: v1
kind: Secret
metadata:
  name: first
  annotations:
    kubectl.kubernetes.io/last-applied-configuration: "{\"data\":{\"password\":\"` + canary + `\"}}"
data:
  token: U0VDUkVULUNBTkFSWS03ZTZhMzY2YQ==
  nested:
    password: ` + canary + `
stringData:
  password: ` + canary + `
---
apiVersion: v1
kind: Secret
metadata:
  name: malformed-but-redacted
data: ` + canary + `
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: ordinary
  annotations:
    kubectl.kubernetes.io/last-applied-configuration: "{\"kind\":\"ConfigMap\"}"
data:
  visible: retained
`},
	})
	got, err := renderRequest(context.Background(), req)
	if err != nil {
		t.Fatalf("Secret render failed: %+v", err)
	}
	encoded, marshalErr := json.Marshal(got)
	if marshalErr != nil {
		t.Fatal(marshalErr)
	}
	body := string(encoded)
	for _, forbidden := range []string{canary, "U0VDUkVULUNBTkFSWS03ZTZhMzY2YQ=="} {
		if strings.Contains(body, forbidden) {
			t.Fatalf("Secret canary %q escaped in %s", forbidden, body)
		}
	}
	if strings.Count(body, "••••••") < 5 {
		t.Fatalf("Secret and manifest annotation values were not redacted: %s", body)
	}
	if !strings.Contains(body, "visible") || !strings.Contains(body, "retained") {
		t.Fatalf("non-Secret data was damaged: %s", body)
	}
}

func TestTemplateErrorUsesValidatedDiagnosticOnly(t *testing.T) {
	const canary = "RAW-SDK-SECRET-0015a665"
	req := helmRequest([]VirtualFile{
		{Path: "chart/Chart.yaml", Source: "apiVersion: v2\nname: demo\nversion: 0.1.0\n"},
		{Path: "chart/templates/bad.yaml", Source: "apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: {{ fail \"" + canary + "\" }}\n"},
	})
	got, err := renderRequest(context.Background(), req)
	if got != nil {
		t.Fatal("failed template returned partial output")
	}
	assertErrorCode(t, err, "TEMPLATE_RENDER_FAILED")
	if !strings.Contains(err.Message, "chart/templates/bad.yaml") || !strings.Contains(err.Message, ":4:") {
		t.Fatalf("safe virtual template diagnostic missing: %+v", err)
	}
	if strings.Contains(err.Message, canary) || strings.Contains(err.Message, "executing") || strings.Contains(err.Message, os.TempDir()) {
		t.Fatalf("raw SDK, Secret, or host path leaked: %+v", err)
	}
}

func TestHelmDNSAndClusterLookupAreDisabled(t *testing.T) {
	for _, expression := range []string{`{{ required "DNS is disabled" (getHostByName "localhost") }}`, `{{ (lookup "v1" "ConfigMap" "default" "x").metadata.name }}`} {
		req := helmRequest([]VirtualFile{
			{Path: "chart/Chart.yaml", Source: "apiVersion: v2\nname: demo\nversion: 0.1.0\n"},
			{Path: "chart/templates/bad.yaml", Source: "apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: " + expression + "\n"},
		})
		got, err := renderRequest(context.Background(), req)
		if got != nil {
			t.Fatalf("disabled Helm capability %s returned output", expression)
		}
		assertErrorCode(t, err, "TEMPLATE_RENDER_FAILED")
	}
}

func TestRenderedOutputLimitAndInvalidYAMLFailClosed(t *testing.T) {
	_, err := processRenderedManifests("helm", "apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: large\ndata:\n  value: "+strings.Repeat("x", maxRenderedBytes)+"\n")
	assertErrorCode(t, err, "OUTPUT_TOO_LARGE")

	const canary = "INVALID-SECRET-CANARY"
	_, err = processRenderedManifests("helm", "kind: Secret\ndata: "+canary+"\n[")
	if err == nil || strings.Contains(err.Message, canary) {
		t.Fatalf("invalid Secret YAML leaked or succeeded: %+v", err)
	}
}

func TestKustomizeSecretGeneratorIsRedacted(t *testing.T) {
	const canary = "KUSTOMIZE-SECRET-CANARY"
	req := Envelope{Version: 1, JobID: "secret-generator", Operation: kustomizeRenderOperation,
		Files:     []VirtualFile{{Path: "kustomization.yaml", Source: "secretGenerator:\n  - name: credentials\n    literals:\n      - password=" + canary + "\n"}},
		Kustomize: &KustomizeOptions{Root: "."}}
	got, err := renderRequest(context.Background(), req)
	if err != nil {
		t.Fatalf("secretGenerator render failed: %+v", err)
	}
	if len(got.Documents) != 1 || !strings.Contains(got.Documents[0].Source, "kind: Secret") || !strings.Contains(got.Documents[0].Source, "••••••") {
		t.Fatalf("secretGenerator did not produce a redacted Secret: %+v", got)
	}
	encoded, _ := json.Marshal(got)
	if strings.Contains(string(encoded), canary) {
		t.Fatal("Kustomize Secret generator canary escaped")
	}
}

func TestSecretCanaryAbsentFromCapturedLogs(t *testing.T) {
	disableHelperNetwork()
	var captured bytes.Buffer
	previous := log.Writer()
	log.SetOutput(&captured)
	defer log.SetOutput(previous)
	log.Print("capture-check")
	const canary = "LOG-SECRET-CANARY"
	req := helmRequest([]VirtualFile{
		{Path: "chart/Chart.yaml", Source: "apiVersion: v2\nname: demo\nversion: 0.1.0\n"},
		{Path: "chart/templates/bad.yaml", Source: "apiVersion: v1\nkind: Secret\nmetadata:\n  name: bad\nstringData:\n  password: {{ fail \"" + canary + "\" }}\n"},
	})
	got, err := renderRequest(context.Background(), req)
	if got != nil || err == nil {
		t.Fatal("failing Secret template did not fail closed")
	}
	if !strings.Contains(captured.String(), "capture-check") {
		t.Fatal("log capture was not active")
	}
	if strings.Contains(captured.String(), canary) || strings.Contains(err.Message, canary) {
		t.Fatalf("Secret canary reached captured logs or error")
	}
}

func TestCancelledRenderRemovesFreshJobDirectory(t *testing.T) {
	before := renderDirectorySnapshot(t)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	got, err := renderRequest(ctx, helmRequest([]VirtualFile{
		{Path: "chart/Chart.yaml", Source: "apiVersion: v2\nname: demo\nversion: 0.1.0\n"},
	}))
	if got != nil {
		t.Fatal("cancelled render returned output")
	}
	assertErrorCode(t, err, "JOB_CANCELLED")
	after := renderDirectorySnapshot(t)
	for name := range after {
		if !before[name] {
			t.Fatalf("cancelled render left a new job directory")
		}
	}
}

func renderDirectorySnapshot(t *testing.T) map[string]bool {
	t.Helper()
	matches, err := filepath.Glob(filepath.Join(os.TempDir(), "k8scnvs-render-*"))
	if err != nil {
		t.Fatal(err)
	}
	result := make(map[string]bool, len(matches))
	for _, name := range matches {
		result[name] = true
	}
	return result
}

func TestRenderedListIsPreservedAndNestedSecretsAreRedacted(t *testing.T) {
	const canary = "LIST-SECRET-CANARY"
	documents, err := processRenderedManifests("kustomize", `apiVersion: v1
kind: List
metadata:
  name: retained-list
items:
  - apiVersion: v1
    kind: Secret
    metadata:
      name: nested
    stringData:
      password: `+canary+`
  - apiVersion: v1
    kind: ConfigMap
    metadata:
      name: ordinary
    data:
      visible: retained
`)
	if err != nil {
		t.Fatalf("List processing failed: %+v", err)
	}
	if len(documents) != 1 || !strings.Contains(documents[0].Source, "kind: List") || !strings.Contains(documents[0].Source, "name: retained-list") {
		t.Fatalf("non-Secret List structure was not preserved: %+v", documents)
	}
	if strings.Contains(documents[0].Source, canary) || !strings.Contains(documents[0].Source, "password: ••••••") || !strings.Contains(documents[0].Source, "visible: retained") {
		t.Fatalf("nested Secret redaction failed: %+v", documents)
	}
}

func fixtureEnvelope(t *testing.T, fixture, operation, root string) Envelope {
	t.Helper()
	req := Envelope{Version: 1, JobID: "fixture-job", Operation: operation}
	if operation == helmRenderOperation {
		req.Helm = &HelmOptions{Root: root, ReleaseName: "release", Namespace: "default"}
	} else {
		req.Kustomize = &KustomizeOptions{Root: root}
	}
	err := filepath.WalkDir(fixture, func(name string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if entry.IsDir() || filepath.Base(name) == "cli-golden.yaml" {
			return nil
		}
		source, err := os.ReadFile(name)
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(fixture, name)
		if err != nil {
			return err
		}
		req.Files = append(req.Files, VirtualFile{Path: filepath.ToSlash(rel), Source: string(source)})
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if validationErr := ValidateEnvelope(req); validationErr != nil {
		t.Fatalf("fixture is invalid: %+v", validationErr)
	}
	return req
}

func helmRequest(files []VirtualFile) Envelope {
	return Envelope{Version: 1, JobID: "helm-job", Operation: helmRenderOperation, Files: files,
		Helm: &HelmOptions{Root: "chart", ReleaseName: "release", Namespace: "default"}}
}

func removeFixturePrefix(files []VirtualFile, prefix string) []VirtualFile {
	result := files[:0]
	for _, file := range files {
		if !strings.HasPrefix(file.Path, prefix) {
			result = append(result, file)
		}
	}
	return result
}

func assertGoldenDocuments(t *testing.T, documents []Document, goldenPath string) {
	t.Helper()
	golden, err := os.ReadFile(goldenPath)
	if err != nil {
		t.Fatal(err)
	}
	got := canonicalDocuments(t, joinDocumentSources(documents))
	want := canonicalDocuments(t, string(golden))
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("SDK output differs from official CLI golden\nGOT:\n%s\nWANT:\n%s", strings.Join(got, "\n---\n"), strings.Join(want, "\n---\n"))
	}
}

func canonicalDocuments(t *testing.T, source string) []string {
	t.Helper()
	nodes, err := (&kio.ByteReader{Reader: strings.NewReader(source), OmitReaderAnnotations: true}).Read()
	if err != nil {
		t.Fatalf("cannot parse rendered/golden YAML: %v", err)
	}
	result := make([]string, 0, len(nodes))
	for _, node := range nodes {
		text, err := node.String()
		if err != nil {
			t.Fatal(err)
		}
		result = append(result, strings.TrimSpace(text))
	}
	return result
}

func joinDocumentSources(documents []Document) string {
	parts := make([]string, len(documents))
	for i, document := range documents {
		parts[i] = document.Source
	}
	return strings.Join(parts, "\n---\n")
}
