// SPDX-License-Identifier: AGPL-3.0-only
package app

import (
	"strings"
	"testing"
)

func validEnvelope() Envelope {
	return Envelope{
		Version:   1,
		JobID:     "job-1",
		Operation: "helm.render",
		Files: []VirtualFile{
			{Path: "chart/Chart.yaml", Source: "apiVersion: v2\nname: demo\nversion: 0.1.0\n"},
			{Path: "chart/templates/configmap.yaml", Source: "apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: demo\n"},
			{Path: "chart/values-one.yaml", Source: "replicas: 2\n"},
			{Path: "chart/values-two.yaml", Source: "replicas: 3\n"},
		},
		Helm: &HelmOptions{
			Root:        "chart",
			ReleaseName: "release",
			Namespace:   "test-ns",
			KubeVersion: "1.31.0",
			APIVersions: []string{"example.com/v1/Capability"},
			ValuesFiles: []string{"values-one.yaml", "values-two.yaml"},
		},
	}
}

func TestValidateEnvelopeRejectsHostilePaths(t *testing.T) {
	badPaths := []string{
		"", "/absolute", `C:/outside`, `c:relative`, `\\server\share`, `chart\Chart.yaml`,
		"../Chart.yaml", "chart/../Chart.yaml", "chart//Chart.yaml", "chart/./Chart.yaml",
		"chart/", ".", "chart/\x00.yaml", "a/b/c/d/e/f/g/h/i/j/k.yaml",
	}
	for _, bad := range badPaths {
		t.Run(strings.ReplaceAll(bad, "/", "_"), func(t *testing.T) {
			req := validEnvelope()
			req.Files[0].Path = bad
			assertErrorCode(t, ValidateEnvelope(req), "INVALID_PATH")
		})
	}
}

func TestValidateEnvelopeRejectsDuplicatesAndWrongOperationOptions(t *testing.T) {
	req := validEnvelope()
	req.Files = append(req.Files, req.Files[0])
	assertErrorCode(t, ValidateEnvelope(req), "INVALID_PATH")

	req = validEnvelope()
	req.Operation = "kustomize.render"
	assertErrorCode(t, ValidateEnvelope(req), "INVALID_REQUEST")

	req = validEnvelope()
	req.Kustomize = &KustomizeOptions{Root: "chart"}
	assertErrorCode(t, ValidateEnvelope(req), "INVALID_REQUEST")

	req = validEnvelope()
	req.Helm.ValuesFiles = []string{"../outside.yaml"}
	assertErrorCode(t, ValidateEnvelope(req), "INVALID_PATH")

	req = validEnvelope()
	req.Helm.ValuesFiles = []string{"missing.yaml"}
	assertErrorCode(t, ValidateEnvelope(req), "INVALID_PATH")
}

func TestValidateEnvelopeRejectsInvalidMetadataAndOptions(t *testing.T) {
	tests := []struct {
		name   string
		mutate func(*Envelope)
		code   string
	}{
		{"version", func(r *Envelope) { r.Version = 2 }, "INVALID_REQUEST"},
		{"empty job", func(r *Envelope) { r.JobID = "" }, "INVALID_JOB_ID"},
		{"job whitespace", func(r *Envelope) { r.JobID = "other job" }, "INVALID_JOB_ID"},
		{"job too long", func(r *Envelope) { r.JobID = strings.Repeat("a", 129) }, "INVALID_JOB_ID"},
		{"operation", func(r *Envelope) { r.Operation = "exec.render" }, "INVALID_REQUEST"},
		{"no files", func(r *Envelope) { r.Files = nil }, "INVALID_REQUEST"},
		{"release uppercase", func(r *Envelope) { r.Helm.ReleaseName = "Bad" }, "INVALID_OPTIONS"},
		{"release flag", func(r *Envelope) { r.Helm.ReleaseName = "--kubeconfig" }, "INVALID_OPTIONS"},
		{"namespace", func(r *Envelope) { r.Helm.Namespace = "bad namespace" }, "INVALID_OPTIONS"},
		{"kube version", func(r *Envelope) { r.Helm.KubeVersion = "1.31;env" }, "INVALID_OPTIONS"},
		{"api version", func(r *Envelope) { r.Helm.APIVersions = []string{"--set=secret"} }, "INVALID_OPTIONS"},
		{"missing helm", func(r *Envelope) { r.Helm = nil }, "INVALID_REQUEST"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			req := validEnvelope()
			test.mutate(&req)
			assertErrorCode(t, ValidateEnvelope(req), test.code)
		})
	}
}

func TestValidateEnvelopeActualByteLimits(t *testing.T) {
	req := validEnvelope()
	req.Files = make([]VirtualFile, 201)
	for i := range req.Files {
		req.Files[i] = VirtualFile{Path: strings.Repeat("a", i%20+1) + "/" + strings.Repeat("b", i%20+1) + string(rune(i+65)) + ".yaml", Source: "x"}
	}
	// Use guaranteed unique, shallow paths rather than relying on declared metadata.
	for i := range req.Files {
		req.Files[i].Path = "chart/" + strings.Repeat("a", i/26+1) + string(rune('a'+i%26)) + ".yaml"
	}
	assertErrorCode(t, ValidateEnvelope(req), "TOO_MANY_FILES")

	req = validEnvelope()
	req.Files[0].Source = strings.Repeat("x", 1<<20+1)
	assertErrorCode(t, ValidateEnvelope(req), "FILE_TOO_LARGE")

	req = validEnvelope()
	req.Files = req.Files[:1]
	req.Files[0].Source = strings.Repeat("x", 1<<20)
	for i := 0; i < 8; i++ {
		req.Files = append(req.Files, VirtualFile{Path: "chart/" + string(rune('a'+i)) + ".yaml", Source: strings.Repeat("x", 1<<20)})
	}
	assertErrorCode(t, ValidateEnvelope(req), "REQUEST_TOO_LARGE")
}

func TestValidateKustomizeEnvelope(t *testing.T) {
	req := Envelope{
		Version: 1, JobID: "kjob", Operation: "kustomize.render",
		Files:     []VirtualFile{{Path: "overlay/kustomization.yaml", Source: "resources: []\n"}},
		Kustomize: &KustomizeOptions{Root: "overlay"},
	}
	if err := ValidateEnvelope(req); err != nil {
		t.Fatalf("valid kustomize request rejected: %+v", err)
	}
	req.Helm = &HelmOptions{}
	assertErrorCode(t, ValidateEnvelope(req), "INVALID_REQUEST")
}

func assertErrorCode(t *testing.T, err *Error, code string) {
	t.Helper()
	if err == nil {
		t.Fatalf("expected %s error, got success", code)
	}
	if err.Code != code {
		t.Fatalf("expected %s, got %+v", code, err)
	}
	if err.Message == "" {
		t.Fatal("stable error message must not be empty")
	}
}
