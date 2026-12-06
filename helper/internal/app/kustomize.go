package app

import (
	"context"
	"path"
	"path/filepath"
	"regexp"
	"strings"

	"kubecanvas.local/helper/internal/isolate"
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
		base := path.Base(file.Path)
		if base != "kustomization.yaml" && base != "kustomization.yml" && base != "Kustomization" {
			continue
		}
		var kustomization map[string]interface{}
		if yaml.Unmarshal([]byte(file.Source), &kustomization) != nil {
			return validationError("INVALID_KUSTOMIZATION", "Kustomization YAML is invalid")
		}
		for _, field := range []string{"generators", "transformers", "validators"} {
			if kustomizationFieldPresent(kustomization[field]) {
				return validationError("PLUGINS_DISABLED", "Kustomize exec, function, and external plugins are disabled")
			}
		}
		for _, field := range []string{"helmCharts", "helmGlobals", "helmChartInflationGenerator"} {
			if kustomizationFieldPresent(kustomization[field]) {
				return validationError("HELM_INFLATION_DISABLED", "Kustomize Helm inflation is disabled")
			}
		}

		var references []string
		for _, field := range []string{"resources", "bases", "components", "crds", "configurations"} {
			references = append(references, stringReferences(kustomization[field], false)...)
		}
		for _, field := range []string{"patches", "patchesJson6902", "replacements"} {
			references = append(references, pathFieldReferences(kustomization[field])...)
		}
		// Strategic-merge entries may be either file names or inline YAML documents.
		references = append(references, stringReferences(kustomization["patchesStrategicMerge"], true)...)
		if openapi, ok := kustomization["openapi"].(map[string]interface{}); ok {
			if reference, ok := openapi["path"].(string); ok {
				references = append(references, reference)
			}
		}
		for _, generator := range []string{"configMapGenerator", "secretGenerator"} {
			entries, _ := kustomization[generator].([]interface{})
			for _, entry := range entries {
				fields, _ := entry.(map[string]interface{})
				references = append(references, generatorReferences(fields["files"], true)...)
				references = append(references, generatorReferences(fields["envs"], false)...)
				references = append(references, generatorReferences(fields["env"], false)...)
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

func stringReferences(value interface{}, skipInlineYAML bool) []string {
	var result []string
	switch typed := value.(type) {
	case string:
		trimmed := strings.TrimSpace(typed)
		inlineDocument := strings.ContainsAny(typed, "\r\n") || strings.HasPrefix(trimmed, "{") || strings.HasPrefix(trimmed, "--- ")
		if !skipInlineYAML || !inlineDocument {
			result = append(result, typed)
		}
	case []interface{}:
		for _, item := range typed {
			result = append(result, stringReferences(item, skipInlineYAML)...)
		}
	}
	return result
}

func pathFieldReferences(value interface{}) []string {
	var result []string
	entries, _ := value.([]interface{})
	for _, entry := range entries {
		switch typed := entry.(type) {
		case string:
			result = append(result, typed)
		case map[string]interface{}:
			if reference, ok := typed["path"].(string); ok {
				result = append(result, reference)
			}
		}
	}
	return result
}

func generatorReferences(value interface{}, stripKeyPrefix bool) []string {
	references := stringReferences(value, false)
	for index, reference := range references {
		if stripKeyPrefix {
			if _, fileName, found := strings.Cut(reference, "="); found {
				references[index] = fileName
			}
		}
	}
	return references
}

func kustomizationFieldPresent(value interface{}) bool {
	switch typed := value.(type) {
	case nil:
		return false
	case []interface{}:
		return len(typed) != 0
	case map[string]interface{}:
		return len(typed) != 0
	case string:
		return typed != ""
	default:
		return true
	}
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
