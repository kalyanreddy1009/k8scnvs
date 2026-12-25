// SPDX-License-Identifier: AGPL-3.0-only
package app

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestLegacyGeneratorEnvCannotReadHostFiles(t *testing.T) {
	for _, generator := range []string{"configMapGenerator", "secretGenerator"} {
		t.Run(generator, func(t *testing.T) {
			const canary = "LEGACY-ENV-HOST-CANARY"
			outside, err := os.CreateTemp(os.TempDir(), "render-legacy-env-*.txt")
			if err != nil {
				t.Fatal(err)
			}
			outsideName := outside.Name()
			defer os.Remove(outsideName)
			if _, err := outside.WriteString("password=" + canary + "\n"); err != nil {
				_ = outside.Close()
				t.Fatal(err)
			}
			if err := outside.Close(); err != nil {
				t.Fatal(err)
			}
			req := Envelope{Version: 1, JobID: "legacy-env", Operation: kustomizeRenderOperation,
				Files:     []VirtualFile{{Path: "overlays/staging/kustomization.yaml", Source: fmt.Sprintf("%s:\n  - name: app\n    env: ../../../%s\n", generator, filepath.Base(outsideName))}},
				Kustomize: &KustomizeOptions{Root: "overlays/staging"}}
			got, renderErr := renderRequest(context.Background(), req)
			if got != nil {
				t.Fatal("legacy generator env read a host file")
			}
			assertErrorCode(t, renderErr, "INVALID_PATH")
		})
	}
}

func TestCaseVariantKustomizationCannotReadHostFiles(t *testing.T) {
	for _, generator := range []string{"configMapGenerator", "secretGenerator"} {
		for _, basename := range []string{"KUSTOMIZATION.YAML", "KUSTOMIZATION.YML", "KUSTOMIZATION"} {
			t.Run(generator+"/"+basename, func(t *testing.T) {
				const canary = "CASEFOLD-ENV-HOST-CANARY"
				outside, err := os.CreateTemp(os.TempDir(), "render-casefold-env-*.txt")
				if err != nil {
					t.Fatal(err)
				}
				outsideName := outside.Name()
				defer os.Remove(outsideName)
				if _, err := outside.WriteString("password=" + canary + "\n"); err != nil {
					_ = outside.Close()
					t.Fatal(err)
				}
				if err := outside.Close(); err != nil {
					t.Fatal(err)
				}
				req := Envelope{Version: 1, JobID: "casefold-env", Operation: kustomizeRenderOperation,
					Files:     []VirtualFile{{Path: "overlays/staging/" + basename, Source: fmt.Sprintf("%s:\n  - name: app\n    env: %s\n", generator, filepath.ToSlash(outsideName))}},
					Kustomize: &KustomizeOptions{Root: "overlays/staging"}}
				got, renderErr := renderRequest(context.Background(), req)
				if got != nil {
					t.Fatal("case-variant kustomization read a host file")
				}
				assertErrorCode(t, renderErr, "INVALID_PATH")
			})
		}
	}
}

func TestRemoteShorthandVariantsFailBeforeSDK(t *testing.T) {
	for _, reference := range []string{
		"GitHub.Com/example/repo",
		"GITHUB.COM/example/repo",
		"nobody@example.invalid:example/repo",
		"build.user@127.0.0.1:example/repo",
	} {
		t.Run(reference, func(t *testing.T) {
			files := []VirtualFile{{Path: "kustomization.yaml", Source: "resources: [" + reference + "]\n"}}
			assertErrorCode(t, preflightKustomize(files), "REMOTE_CONTENT_NOT_DOWNLOADED")
		})
	}
}

func TestMissingKustomizeContentFailsBeforeSDK(t *testing.T) {
	files := []VirtualFile{{Path: "overlays/staging/kustomization.yaml", Source: "resources: [../../base]\n"}}
	err := preflightKustomize(files)
	assertErrorCode(t, err, "LOCAL_CONTENT_NOT_AVAILABLE")
	if !strings.Contains(err.Message, "unavailable") {
		t.Fatal("missing content error does not explain local unavailability")
	}
}

func TestTypedSecretListItemsAreRedacted(t *testing.T) {
	const canary = "TYPED-SECRET-LIST-CANARY"
	documents, err := processRenderedManifests("kustomize", `apiVersion: v1
kind: SecretList
items:
  - apiVersion: v1
    kind: Secret
    metadata:
      name: nested
    stringData:
      password: `+canary+`
`)
	if err != nil {
		t.Fatalf("typed SecretList processing failed: %+v", err)
	}
	if len(documents) != 1 || strings.Contains(documents[0].Source, canary) || !strings.Contains(documents[0].Source, "password: ••••••") {
		t.Fatal("typed SecretList item was not redacted")
	}
}

func TestDuplicateMappingKeysFailClosed(t *testing.T) {
	for _, test := range []struct {
		name   string
		source string
	}{
		{name: "kind", source: "apiVersion: v1\nkind: ConfigMap\nkind: Secret\nmetadata:\n  name: duplicate\n"},
		{name: "data", source: "apiVersion: v1\nkind: Secret\nmetadata:\n  name: duplicate\ndata:\n  password: first\n  password: second\n"},
		{name: "annotations", source: "apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: duplicate\n  annotations:\n    example.com/key: first\n    example.com/key: second\n"},
		{name: "nested list", source: "apiVersion: v1\nkind: List\nitems:\n  - apiVersion: v1\n    kind: ConfigMap\n    metadata:\n      name: first\n      name: second\n"},
	} {
		t.Run(test.name, func(t *testing.T) {
			documents, err := processRenderedManifests("helm", test.source)
			if documents != nil {
				t.Fatal("duplicate mapping keys produced documents")
			}
			assertErrorCode(t, err, "INVALID_RENDERED_OUTPUT")
		})
	}
}

func TestHelmAliasExpansionRechecksVirtualFileCap(t *testing.T) {
	var chart strings.Builder
	chart.WriteString("apiVersion: v2\nname: root\nversion: 0.1.0\ndependencies:\n")
	for index := 0; index < maxFiles+1; index++ {
		fmt.Fprintf(&chart, "  - name: child\n    alias: a%03d\n    version: 0.1.0\n    repository: file://local/child\n", index)
	}
	req := helmRequest([]VirtualFile{
		{Path: "chart/Chart.yaml", Source: chart.String()},
		{Path: "chart/templates/configmap.yaml", Source: "apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: root\n"},
		{Path: "chart/local/child/Chart.yaml", Source: "apiVersion: v2\nname: child\nversion: 0.1.0\n"},
	})
	got, err := renderRequest(context.Background(), req)
	if got != nil {
		t.Fatal("expanded aliases bypassed the virtual file cap")
	}
	assertErrorCode(t, err, "TOO_MANY_FILES")
}

func TestHelperHTTPServerHasActiveIOTimeouts(t *testing.T) {
	running, err := startHelper(testOrigin, filepath.Join(t.TempDir(), "session.json"), 0, os.Stdout)
	if err != nil {
		t.Fatal(err)
	}
	defer running.Close()
	if running.server.ReadTimeout != 15*time.Second || running.server.WriteTimeout != 15*time.Second {
		t.Fatalf("active HTTP timeouts are not configured: read=%v write=%v", running.server.ReadTimeout, running.server.WriteTimeout)
	}
}

func TestCaseVariedKustomizeFieldsCannotEscapeContainment(t *testing.T) {
	for _, test := range []struct {
		name   string
		source string
		code   string
	}{
		{name: "generator", source: "ConfigMapGenerator:\n  - name: host-copy\n    files:\n      - leak=/etc/passwd\n", code: "INVALID_PATH"},
		{name: "resources", source: "Resources:\n  - github.com/example/repository\n", code: "REMOTE_CONTENT_NOT_DOWNLOADED"},
	} {
		t.Run(test.name, func(t *testing.T) {
			files := []VirtualFile{{Path: "kustomization.yaml", Source: test.source}}
			assertErrorCode(t, preflightKustomize(files), test.code)
		})
	}
}

func TestHelmDependencyExpansionHonorsCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	req := helmRequest([]VirtualFile{
		{Path: "chart/Chart.yaml", Source: "apiVersion: v2\nname: root\nversion: 0.1.0\ndependencies:\n  - name: child\n    repository: file://local/child\n"},
		{Path: "chart/local/child/Chart.yaml", Source: "apiVersion: v2\nname: child\nversion: 0.1.0\n"},
	})
	_, _, err := prepareHelmDependenciesContext(ctx, req)
	assertErrorCode(t, err, "JOB_CANCELLED")
}

func TestMalformedTypedSecretListFailsClosed(t *testing.T) {
	const canary = "MALFORMED-TYPED-LIST-CANARY"
	documents, err := processRenderedManifests("kustomize", `apiVersion: v1
kind: SecretList
items:
  apiVersion: v1
  kind: Secret
  stringData:
    password: `+canary+`
`)
	if documents != nil {
		t.Fatal("malformed typed SecretList produced documents")
	}
	assertErrorCode(t, err, "INVALID_RENDERED_OUTPUT")
}

func TestCaseVariedSecretFieldsCannotBypassRedaction(t *testing.T) {
	const canary = "CASE-VARIED-SECRET-CANARY"
	t.Run("Secret fields", func(t *testing.T) {
		documents, err := processRenderedManifests("kustomize", `apiVersion: v1
Kind: Secret
metadata:
  name: varied
StringData:
  password: `+canary+`
`)
		if err != nil {
			t.Fatalf("case-varied Secret processing failed: %+v", err)
		}
		if len(documents) != 1 || strings.Contains(documents[0].Source, canary) {
			t.Fatal("case-varied Secret fields escaped redaction")
		}
	})
	t.Run("typed list items", func(t *testing.T) {
		documents, err := processRenderedManifests("kustomize", `apiVersion: v1
Kind: SecretList
Items:
  apiVersion: v1
  kind: Secret
  stringData:
    password: `+canary+`
`)
		if documents != nil {
			t.Fatal("case-varied malformed typed list produced documents")
		}
		assertErrorCode(t, err, "INVALID_RENDERED_OUTPUT")
	})
	t.Run("case-insensitive duplicates", func(t *testing.T) {
		documents, err := processRenderedManifests("kustomize", "apiVersion: v1\nkind: ConfigMap\nKind: Secret\nmetadata:\n  name: duplicate\n")
		if documents != nil {
			t.Fatal("case-varied duplicate kind keys produced documents")
		}
		assertErrorCode(t, err, "INVALID_RENDERED_OUTPUT")
	})
}

func TestMergeAndUnicodeSecretHandling(t *testing.T) {
	t.Run("merge keys fail closed", func(t *testing.T) {
		const canary = "MERGE-SECRET-CANARY"
		documents, err := processRenderedManifests("kustomize", `apiVersion: v1
kind: Secret
<<: &secret_defaults
  stringData:
    password: `+canary+`
metadata:
  name: merged
`)
		if documents != nil {
			t.Fatal("merge keys produced documents instead of failing closed")
		}
		assertErrorCode(t, err, "INVALID_RENDERED_OUTPUT")
	})
	t.Run("unicode fold duplicates fail closed", func(t *testing.T) {
		documents, err := processRenderedManifests("kustomize", `apiVersion: v1
kind: Secret
stringData:
  password: benign
ſtringData:
  password: UNICODE-CANARY
`)
		if documents != nil {
			t.Fatal("unicode simple-fold duplicate fields produced documents")
		}
		assertErrorCode(t, err, "INVALID_RENDERED_OUTPUT")
	})
	t.Run("case-sensitive data keys remain valid", func(t *testing.T) {
		documents, err := processRenderedManifests("kustomize", `apiVersion: v1
kind: Secret
stringData:
  password: first
  Password: second
`)
		if err != nil {
			t.Fatalf("case-sensitive Secret keys were rejected: %+v", err)
		}
		if len(documents) != 1 || !strings.Contains(documents[0].Source, "password: ••••••") || !strings.Contains(documents[0].Source, "Password: ••••••") {
			t.Fatal("case-sensitive Secret keys were not preserved and redacted")
		}
	})
}

func TestAliasAndMergeShadowingCannotBypassRedaction(t *testing.T) {
	t.Run("aliased scalar kind fails closed", func(t *testing.T) {
		const canary = "ALIAS-KIND-CANARY"
		documents, err := processRenderedManifests("kustomize", `apiVersion: v1
type: &secret_kind Secret
kind: *secret_kind
stringData:
  password: `+canary+`
`)
		if documents != nil {
			t.Fatal("aliased kind produced documents instead of failing closed")
		}
		assertErrorCode(t, err, "INVALID_RENDERED_OUTPUT")
	})
	t.Run("shadowed merged fields fail closed", func(t *testing.T) {
		const canary = "SHADOWED-MERGE-CANARY"
		documents, err := processRenderedManifests("kustomize", `apiVersion: v1
kind: Secret
stringData:
  password: benign
<<: &defaults
  stringData:
    password: `+canary+`
metadata:
  name: shadowed
`)
		if documents != nil {
			t.Fatal("shadowed merge produced documents instead of failing closed")
		}
		assertErrorCode(t, err, "INVALID_RENDERED_OUTPUT")
	})
	t.Run("cyclic list aliases fail safely", func(t *testing.T) {
		documents, err := processRenderedManifests("kustomize", `apiVersion: v1
kind: List
items:
  - &item
    apiVersion: v1
    kind: List
    items:
      - *item
`)
		if documents != nil {
			t.Fatal("cyclic list aliases produced documents")
		}
		assertErrorCode(t, err, "INVALID_RENDERED_OUTPUT")
	})
}

func TestManifestAndMalformedSecretAnnotationsAreRedacted(t *testing.T) {
	const canary = "ANNOTATION-SECRET-CANARY"
	documents, err := processRenderedManifests("helm", `apiVersion: v1
kind: ConfigMap
metadata:
  name: annotations
  annotations:
    example.com/embedded: '{"apiVersion":"v1","kind":"Secret","stringData":{"password":"`+canary+`"}}'
    example.com/malformed: '{"apiVersion":"v1","kind":"Secret","stringData":{"password":"`+canary+`"}'
    example.com/plain: ordinary
data:
  visible: retained
`)
	if err != nil {
		t.Fatalf("annotation processing failed: %+v", err)
	}
	if len(documents) != 1 || strings.Contains(documents[0].Source, canary) {
		t.Fatal("manifest-bearing annotation escaped redaction")
	}
	if !strings.Contains(documents[0].Source, "example.com/plain: ordinary") || !strings.Contains(documents[0].Source, "visible: retained") {
		t.Fatal("ordinary annotations or data were damaged")
	}
}
