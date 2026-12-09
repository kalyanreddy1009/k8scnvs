// SPDX-License-Identifier: AGPL-3.0-only
package app

import (
	"context"
	"path"
	"path/filepath"
	"regexp"
	"strings"

	"k8scnvs.local/helper/internal/isolate"
	"sigs.k8s.io/kustomize/api/krusty"
	"sigs.k8s.io/kustomize/api/types"
	"sigs.k8s.io/kustomize/kyaml/filesys"
	"sigs.k8s.io/yaml"
)

var (
	remoteReferencePattern    = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9+.-]*:`)
	scpRemoteReferencePattern = regexp.MustCompile(`^[^/@:\s]+@[^/:\s]+:`)
)

func preflightKustomize(files []VirtualFile) *Error {
	present := make(map[string]struct{}, len(files))
	for _, file := range files {
		present[file.Path] = struct{}{}
	}
	for _, file := range files {
		base := strings.ToLower(path.Base(file.Path))
		if base != "kustomization.yaml" && base != "kustomization.yml" && base != "kustomization" {
			continue
		}
		var kustomization types.Kustomization
		if err := yaml.Unmarshal([]byte(file.Source), &kustomization); err != nil {
			return validationError("INVALID_KUSTOMIZATION", "Kustomization YAML is invalid")
		}
		if len(kustomization.Generators)+len(kustomization.Transformers)+len(kustomization.Validators) > 0 {
			return validationError("PLUGINS_DISABLED", "Kustomize exec, function, and external plugins are disabled")
		}
		if kustomization.HelmGlobals != nil || len(kustomization.HelmCharts)+len(kustomization.HelmChartInflationGenerator) > 0 {
			return validationError("HELM_INFLATION_DISABLED", "Kustomize Helm inflation is disabled")
		}

		var references []string
		references = append(references, kustomization.Resources...)
		references = append(references, kustomization.Bases...)
		references = append(references, kustomization.Components...)
		references = append(references, kustomization.Crds...)
		references = append(references, kustomization.Configurations...)
		for _, patch := range append(append([]types.Patch{}, kustomization.Patches...), kustomization.PatchesJson6902...) {
			if patch.Path != "" {
				references = append(references, patch.Path)
			}
		}
		for _, replacement := range kustomization.Replacements {
			if replacement.Path != "" {
				references = append(references, replacement.Path)
			}
		}
		for _, patch := range kustomization.PatchesStrategicMerge {
			if !inlineKustomizeDocument(string(patch)) {
				references = append(references, string(patch))
			}
		}
		if reference := kustomization.OpenAPI["path"]; reference != "" {
			references = append(references, reference)
		}
		for _, generator := range kustomization.ConfigMapGenerator {
			references = append(references, generatorReferences(generator.FileSources, true)...)
			references = append(references, generatorReferences(generator.EnvSources, false)...)
			if generator.EnvSource != "" {
				references = append(references, generatorReferences([]string{generator.EnvSource}, false)...)
			}
		}
		for _, generator := range kustomization.SecretGenerator {
			references = append(references, generatorReferences(generator.FileSources, true)...)
			references = append(references, generatorReferences(generator.EnvSources, false)...)
			if generator.EnvSource != "" {
				references = append(references, generatorReferences([]string{generator.EnvSource}, false)...)
			}
		}
		for _, reference := range references {
			if err := validateKustomizeReference(path.Dir(file.Path), reference, present); err != nil {
				return err
			}
		}
	}
	return nil
}

func validateKustomizeReference(kustomizationDir, reference string, present map[string]struct{}) *Error {
	if reference == "" || strings.HasPrefix(reference, "/") || strings.ContainsAny(reference, "\\\x00\r\n") ||
		(len(reference) >= 2 && reference[1] == ':') {
		return validationError("INVALID_PATH", "Kustomize references must use local relative POSIX paths")
	}
	lowerReference := strings.ToLower(reference)
	if remoteReferencePattern.MatchString(reference) || scpRemoteReferencePattern.MatchString(reference) ||
		strings.HasPrefix(reference, "git@") || strings.HasPrefix(lowerReference, "github.com/") ||
		strings.HasPrefix(lowerReference, "github.com:") || strings.HasPrefix(lowerReference, "gitlab.com/") ||
		strings.HasPrefix(lowerReference, "bitbucket.org/") || strings.ContainsAny(reference, ":?#") {
		return validationError("REMOTE_CONTENT_NOT_DOWNLOADED", "remote Kustomize content was not downloaded; use local files for offline rendering")
	}
	resolved := path.Clean(path.Join(kustomizationDir, reference))
	if resolved == ".." || strings.HasPrefix(resolved, "../") {
		return validationError("INVALID_PATH", "Kustomize reference escapes the virtual job root")
	}
	if !virtualContentPresent(present, resolved) {
		return validationError("LOCAL_CONTENT_NOT_AVAILABLE", "local Kustomize content is unavailable in the virtual files; remote content was not downloaded")
	}
	return nil
}

func virtualContentPresent(present map[string]struct{}, resolved string) bool {
	if _, ok := present[resolved]; ok {
		return true
	}
	prefix := ""
	if resolved != "." {
		prefix = resolved + "/"
	}
	for name := range present {
		if strings.HasPrefix(name, prefix) {
			return true
		}
	}
	return false
}

func inlineKustomizeDocument(value string) bool {
	trimmed := strings.TrimSpace(value)
	return strings.ContainsAny(value, "\r\n") || strings.HasPrefix(trimmed, "{") || strings.HasPrefix(trimmed, "--- ")
}

func generatorReferences(references []string, stripKeyPrefix bool) []string {
	result := append([]string(nil), references...)
	for index, reference := range result {
		if stripKeyPrefix {
			if _, fileName, found := strings.Cut(reference, "="); found {
				result[index] = fileName
			}
		}
	}
	return result
}

func renderKustomize(ctx context.Context, jobDir *isolate.Dir, req Envelope) (string, *Error) {
	if ctx.Err() != nil {
		return "", contextError(ctx)
	}
	options := krusty.MakeDefaultOptions()
	options.Reorder = krusty.ReorderOptionLegacy
	// Every file-bearing reference is preflighted against the virtual job root;
	// None permits standard overlays to reach project-internal ../ bases safely.
	options.LoadRestrictions = types.LoadRestrictionsNone
	options.PluginConfig = types.DisabledPluginConfig()
	options.AddManagedbyLabel = false
	buildPath := filepath.Join(jobDir.Root(), filepath.FromSlash(req.Kustomize.Root))
	resources, err := krusty.MakeKustomizer(options).Run(filesys.MakeFsOnDisk(), buildPath)
	if err != nil {
		return "", validationError("KUSTOMIZE_RENDER_FAILED", "Kustomize could not render the local configuration")
	}
	if ctx.Err() != nil {
		return "", contextError(ctx)
	}
	output, err := resources.AsYaml()
	if err != nil {
		return "", validationError("KUSTOMIZE_RENDER_FAILED", "Kustomize could not serialize the rendered resources")
	}
	return string(output), nil
}
