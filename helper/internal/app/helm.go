// SPDX-License-Identifier: AGPL-3.0-only
package app

import (
	"context"
	"net/url"
	"path"
	"path/filepath"
	"regexp"
	"strings"

	"helm.sh/helm/v3/pkg/action"
	"helm.sh/helm/v3/pkg/chart/loader"
	"helm.sh/helm/v3/pkg/chartutil"
	"k8scnvs.local/helper/internal/isolate"
	"sigs.k8s.io/yaml"
)

type helmChartMetadata struct {
	Dependencies []struct {
		Name       string `json:"name"`
		Alias      string `json:"alias"`
		Repository string `json:"repository"`
	} `json:"dependencies"`
}

var templateLocationPattern = regexp.MustCompile(`(?:execution|parse) error (?:at|in) \(([A-Za-z0-9._/-]+):([0-9]+)(?::([0-9]+))?\)`)

func prepareHelmDependencies(req Envelope) ([]VirtualFile, []Warning, *Error) {
	return prepareHelmDependenciesContext(context.Background(), req)
}

func prepareHelmDependenciesContext(ctx context.Context, req Envelope) ([]VirtualFile, []Warning, *Error) {
	if ctx.Err() != nil {
		return nil, nil, contextError(ctx)
	}
	root := req.Helm.Root
	original := append([]VirtualFile(nil), req.Files...)
	byPath := make(map[string]VirtualFile, len(original))
	totalSource := 0
	for _, file := range original {
		byPath[file.Path] = file
		totalSource += len(file.Source)
	}
	extra := make([]VirtualFile, 0)
	copied := make(map[string]struct{})
	remoteVendored := false
	for _, file := range original {
		if ctx.Err() != nil {
			return nil, nil, contextError(ctx)
		}
		if path.Base(file.Path) != "Chart.yaml" || !pathWithin(root, file.Path) {
			continue
		}
		var metadata helmChartMetadata
		if yaml.Unmarshal([]byte(file.Source), &metadata) != nil {
			continue
		}
		chartDir := path.Dir(file.Path)
		for _, dependency := range metadata.Dependencies {
			if ctx.Err() != nil {
				return nil, nil, contextError(ctx)
			}
			name := dependency.Name
			if dependency.Alias != "" {
				name = dependency.Alias
			}
			if !validDependencySegment(name) || !validDependencySegment(dependency.Name) {
				return nil, nil, validationError("INVALID_DEPENDENCY", "chart dependency contains an invalid local name")
			}
			vendored := false
			for _, candidate := range []string{name, dependency.Name} {
				if _, ok := byPath[path.Join(chartDir, "charts", candidate, "Chart.yaml")]; ok {
					vendored = true
				}
			}
			repository := strings.TrimSpace(dependency.Repository)
			if repository == "" {
				if !vendored {
					return nil, nil, validationError("DEPENDENCY_NOT_AVAILABLE", "chart dependency content is not available locally")
				}
				continue
			}
			if strings.HasPrefix(repository, "file:") && !strings.HasPrefix(repository, "file://") {
				return nil, nil, validationError("INVALID_DEPENDENCY", "file dependency must use a contained file:// path")
			}
			if !strings.HasPrefix(repository, "file://") {
				if !vendored {
					return nil, nil, validationError("REMOTE_DEPENDENCY_NOT_DOWNLOADED", "remote chart dependency content was not downloaded; add a vendored copy for offline rendering")
				}
				remoteVendored = true
				continue
			}
			localName, err := url.PathUnescape(strings.TrimPrefix(repository, "file://"))
			if err != nil || !validRelativeDirectory(localName) {
				return nil, nil, validationError("INVALID_DEPENDENCY", "file dependency must use a contained normalized relative path")
			}
			sourceDir := path.Join(chartDir, localName)
			if !pathWithin(chartDir, sourceDir) {
				return nil, nil, validationError("INVALID_DEPENDENCY", "file dependency escapes its declaring chart")
			}
			destinationDir := path.Join(chartDir, "charts", name)
			if sourceDir == destinationDir || vendored {
				continue
			}
			if _, ok := byPath[path.Join(sourceDir, "Chart.yaml")]; !ok {
				return nil, nil, validationError("DEPENDENCY_NOT_AVAILABLE", "local chart dependency content is not available")
			}
			prefix := sourceDir + "/"
			copiedFiles := 0
			for _, candidate := range original {
				if ctx.Err() != nil {
					return nil, nil, contextError(ctx)
				}
				if !strings.HasPrefix(candidate.Path, prefix) {
					continue
				}
				destination := path.Join(destinationDir, strings.TrimPrefix(candidate.Path, prefix))
				if _, exists := byPath[destination]; exists {
					return nil, nil, validationError("INVALID_DEPENDENCY", "local chart dependencies overlap")
				}
				if _, exists := copied[destination]; exists {
					return nil, nil, validationError("INVALID_DEPENDENCY", "local chart dependencies overlap")
				}
				if len(original)+len(extra)+1 > maxFiles {
					return nil, nil, validationError("TOO_MANY_FILES", "expanded chart dependencies exceed the virtual file limit")
				}
				if totalSource+len(candidate.Source) > maxSourceBytes {
					return nil, nil, validationError("REQUEST_TOO_LARGE", "expanded chart dependencies exceed the source size limit")
				}
				copied[destination] = struct{}{}
				extra = append(extra, VirtualFile{Path: destination, Source: candidate.Source})
				totalSource += len(candidate.Source)
				copiedFiles++
			}
			if copiedFiles == 0 {
				return nil, nil, validationError("DEPENDENCY_NOT_AVAILABLE", "local chart dependency content is not available")
			}
		}
	}
	warnings := []Warning{}
	if remoteVendored {
		warnings = append(warnings, Warning{Code: "REMOTE_DEPENDENCY_NOT_DOWNLOADED",
			Message: "remote dependency was not downloaded; the vendored copy was used and no network occurred"})
	}
	return append(original, extra...), warnings, nil
}

func renderHelm(ctx context.Context, jobDir *isolate.Dir, req Envelope) (string, *Error) {
	helm := req.Helm
	chartPath := filepath.Join(jobDir.Root(), filepath.FromSlash(helm.Root))
	loadedChart, err := loader.Load(chartPath)
	if err != nil {
		return "", validationError("CHART_LOAD_FAILED", "Helm could not load the virtual chart")
	}
	values := make(map[string]interface{})
	for _, name := range helm.ValuesFiles {
		virtualName := name
		if helm.Root != "." {
			virtualName = path.Join(helm.Root, name)
		}
		data, err := jobDir.ReadFile(virtualName)
		if err != nil {
			return "", validationError("INVALID_VALUES", "a values file could not be read securely")
		}
		current, err := chartutil.ReadValues(data)
		if err != nil {
			return "", validationError("INVALID_VALUES", "a values file contains invalid YAML")
		}
		values = chartutil.MergeTables(current, values)
	}
	configuration := &action.Configuration{Log: func(string, ...interface{}) {}}
	install := action.NewInstall(configuration)
	install.ClientOnly = true
	install.DryRun = true
	install.DryRunOption = "client"
	install.ReleaseName = helm.ReleaseName
	install.Namespace = helm.Namespace
	if install.Namespace == "" {
		install.Namespace = "default"
	}
	install.IncludeCRDs = true
	install.DependencyUpdate = false
	install.EnableDNS = false
	install.PostRenderer = nil
	if helm.KubeVersion != "" {
		version, err := chartutil.ParseKubeVersion(helm.KubeVersion)
		if err != nil {
			return "", validationError("INVALID_OPTIONS", "kubeVersion is not a valid Kubernetes version")
		}
		install.KubeVersion = version
	}
	install.APIVersions = append(chartutil.VersionSet(nil), helm.APIVersions...)
	release, err := install.RunWithContext(ctx, loadedChart, values)
	if err != nil {
		return "", safeHelmRenderError(err, helm.Root, loadedChart.Name())
	}
	if release == nil {
		return "", validationError("HELM_RENDER_FAILED", "Helm did not produce a rendered release")
	}
	return release.Manifest, nil
}

func safeHelmRenderError(err error, root, chartName string) *Error {
	if match := templateLocationPattern.FindStringSubmatch(err.Error()); len(match) == 4 {
		templateName := match[1]
		prefix := chartName + "/"
		if strings.HasPrefix(templateName, prefix) {
			virtualName := strings.TrimPrefix(templateName, prefix)
			if root != "." {
				virtualName = path.Join(root, virtualName)
			}
			if validRelativeFile(virtualName) {
				location := virtualName + ":" + match[2]
				if match[3] != "" {
					location += ":" + match[3]
				}
				return validationError("TEMPLATE_RENDER_FAILED", "template rendering failed at "+location)
			}
		}
	}
	return validationError("TEMPLATE_RENDER_FAILED", "template rendering failed")
}

func pathWithin(root, name string) bool {
	if root == "." {
		return name != ".." && !strings.HasPrefix(name, "../")
	}
	return name == root || strings.HasPrefix(name, root+"/")
}

func validDependencySegment(name string) bool {
	return name != "" && len(name) <= 128 && !strings.ContainsAny(name, "/\\\x00") && name != "." && name != ".."
}
