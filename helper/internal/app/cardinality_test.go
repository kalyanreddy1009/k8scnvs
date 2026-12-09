// SPDX-License-Identifier: AGPL-3.0-only
package app

import (
	"strings"
	"testing"
)

func TestRenderedManifestDocumentCountLimit(t *testing.T) {
	for _, count := range []int{200, 201} {
		t.Run(string(rune('0'+count-200)), func(t *testing.T) {
			source := strings.TrimSuffix(strings.Repeat("apiVersion: v1\nkind: ConfigMap\n---\n", count), "---\n")
			documents, err := processRenderedManifests("helm", source)
			if count == 200 {
				if err != nil || len(documents) != 200 {
					t.Fatalf("200-document control failed: %d %+v", len(documents), err)
				}
				return
			}
			if err == nil || documents != nil {
				t.Fatal("201 rendered documents were accepted")
			}
			assertErrorCode(t, err, "OUTPUT_TOO_LARGE")
		})
	}
}

func TestWorkerSuccessDocumentCountLimit(t *testing.T) {
	for _, count := range []int{200, 201} {
		t.Run(string(rune('0'+count-200)), func(t *testing.T) {
			documents := make([]Document, count)
			for index := range documents {
				documents[index] = Document{FileName: "rendered.yaml", Source: "apiVersion: v1\nkind: ConfigMap\n"}
			}
			success := &RenderSuccess{
				Provenance: Provenance{Tool: "helm", Version: helmSDKVersion, Rendered: true},
				Documents:  documents,
				Warnings:   []Warning{},
			}
			if got := validWorkerSuccess(success, helmRenderOperation); got != (count == 200) {
				t.Fatalf("unexpected validWorkerSuccess result for %d documents: %v", count, got)
			}
		})
	}
}
