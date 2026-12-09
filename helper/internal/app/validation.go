// SPDX-License-Identifier: AGPL-3.0-only
package app

import (
	"path"
	"regexp"
	"strings"
	"unicode/utf8"
)

var (
	jobIDPattern       = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$`)
	releasePattern     = regexp.MustCompile(`^[a-z0-9]([-a-z0-9]*[a-z0-9])?$`)
	namespacePattern   = regexp.MustCompile(`^[a-z0-9]([-a-z0-9]*[a-z0-9])?$`)
	kubeVersionPattern = regexp.MustCompile(`^v?[0-9]+\.[0-9]+\.[0-9]+([-+][0-9A-Za-z.-]+)?$`)
	apiVersionPattern  = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._/-]{0,255}$`)
)

func validationError(code, message string) *Error {
	return &Error{Code: code, Message: message}
}

func ValidateEnvelope(req Envelope) *Error {
	if req.Version != 1 || (req.Operation != helmRenderOperation && req.Operation != kustomizeRenderOperation) {
		return validationError("INVALID_REQUEST", "request version or operation is not supported")
	}
	if !jobIDPattern.MatchString(req.JobID) {
		return validationError("INVALID_JOB_ID", "jobId must contain 1 to 128 allowed identifier characters")
	}
	seen, err := validateVirtualFiles(req.Files)
	if err != nil {
		return err
	}
	switch req.Operation {
	case helmRenderOperation:
		if req.Helm == nil || req.Kustomize != nil || !validRoot(req.Helm.Root) {
			return validationError("INVALID_REQUEST", "helm options must contain a valid root and no kustomize options")
		}
		helm := req.Helm
		if len(helm.ReleaseName) == 0 || len(helm.ReleaseName) > 53 || !releasePattern.MatchString(helm.ReleaseName) {
			return validationError("INVALID_OPTIONS", "releaseName is not a valid Helm release name")
		}
		if helm.Namespace != "" && (len(helm.Namespace) > 63 || !namespacePattern.MatchString(helm.Namespace)) {
			return validationError("INVALID_OPTIONS", "namespace is not a valid Kubernetes namespace")
		}
		if helm.KubeVersion != "" && !kubeVersionPattern.MatchString(helm.KubeVersion) {
			return validationError("INVALID_OPTIONS", "kubeVersion is not a valid Kubernetes version")
		}
		valuePaths := make(map[string]struct{}, len(helm.ValuesFiles))
		for _, name := range helm.APIVersions {
			if !apiVersionPattern.MatchString(name) {
				return validationError("INVALID_OPTIONS", "apiVersions contains an invalid capability")
			}
		}
		for _, name := range helm.ValuesFiles {
			if !validRelativeFile(name) {
				return validationError("INVALID_PATH", "values files must be normalized paths relative to the chart root")
			}
			virtualName := name
			if helm.Root != "." {
				virtualName = path.Join(helm.Root, name)
			}
			if _, exists := seen[virtualName]; !exists {
				return validationError("INVALID_PATH", "a values file is not present in the virtual chart")
			}
			if _, exists := valuePaths[virtualName]; exists {
				return validationError("INVALID_PATH", "values files must not be repeated")
			}
			valuePaths[virtualName] = struct{}{}
		}
	case kustomizeRenderOperation:
		if req.Kustomize == nil || req.Helm != nil || !validRoot(req.Kustomize.Root) {
			return validationError("INVALID_REQUEST", "kustomize options must contain a valid root and no helm options")
		}
	}
	return nil
}

func validateVirtualFiles(files []VirtualFile) (map[string]struct{}, *Error) {
	if len(files) == 0 {
		return nil, validationError("INVALID_REQUEST", "at least one virtual file is required")
	}
	if len(files) > maxFiles {
		return nil, validationError("TOO_MANY_FILES", "the request contains too many virtual files")
	}
	seen := make(map[string]struct{}, len(files))
	total := 0
	for _, file := range files {
		if !validRelativeFile(file.Path) {
			return nil, validationError("INVALID_PATH", "virtual file paths must be unique normalized relative POSIX paths")
		}
		if _, exists := seen[file.Path]; exists {
			return nil, validationError("INVALID_PATH", "virtual file paths must be unique normalized relative POSIX paths")
		}
		seen[file.Path] = struct{}{}
		if len(file.Source) > maxFileBytes {
			return nil, validationError("FILE_TOO_LARGE", "a virtual file exceeds the source size limit")
		}
		total += len(file.Source)
		if total > maxSourceBytes {
			return nil, validationError("REQUEST_TOO_LARGE", "virtual file sources exceed the total size limit")
		}
	}
	return seen, nil
}

func validRoot(root string) bool {
	return root == "." || validRelativeDirectory(root)
}

func validRelativeDirectory(name string) bool {
	return validRelativePath(name, false)
}

func validRelativeFile(name string) bool {
	return validRelativePath(name, true)
}

func validRelativePath(name string, file bool) bool {
	if name == "" || !utf8.ValidString(name) || strings.ContainsAny(name, "\\\x00") || strings.HasPrefix(name, "/") {
		return false
	}
	if len(name) > 512 || (len(name) >= 2 && name[1] == ':') || path.Clean(name) != name {
		return false
	}
	if file && strings.HasSuffix(name, "/") {
		return false
	}
	depth := 0
	for _, r := range name {
		if r < 0x20 || r == 0x7f {
			return false
		}
	}
	for _, part := range strings.Split(name, "/") {
		if part == "" || part == "." || part == ".." {
			return false
		}
		depth++
	}
	return depth <= 10
}
