// SPDX-License-Identifier: AGPL-3.0-only
package app

import (
	"context"
	"errors"

	"k8scnvs.local/helper/internal/isolate"
)

const (
	helmSDKVersion      = "v3.20.0"
	kustomizeSDKVersion = "v5.8.3"
)

func renderRequest(ctx context.Context, req Envelope) (success *RenderSuccess, resultErr *Error) {
	disableHelperNetwork()
	if err := ValidateEnvelope(req); err != nil {
		return nil, err
	}
	files := req.Files
	warnings := make([]Warning, 0)
	if req.Operation == helmRenderOperation {
		var err *Error
		files, warnings, err = prepareHelmDependenciesContext(ctx, req)
		if err != nil {
			return nil, err
		}
		if _, err := validateVirtualFiles(files); err != nil {
			return nil, err
		}
	} else if err := preflightKustomize(req.Files); err != nil {
		return nil, err
	}
	req.Files = files

	jobDir, err := isolate.NewDir("k8scnvs-render-")
	if err != nil {
		return nil, validationError("ISOLATION_FAILED", "could not create an isolated render directory")
	}
	defer func() {
		if jobDir.Remove() != nil && resultErr == nil {
			success = nil
			resultErr = validationError("CLEANUP_FAILED", "could not clean up the isolated render directory")
		}
	}()
	for _, file := range files {
		if ctx.Err() != nil {
			return nil, contextError(ctx)
		}
		if err := jobDir.WriteFile(file.Path, []byte(file.Source)); err != nil {
			return nil, validationError("ISOLATION_FAILED", "could not materialize the virtual input securely")
		}
	}

	success, resultErr = renderRequestWorker(ctx, jobDir, req)
	if resultErr != nil {
		return nil, resultErr
	}
	success.Warnings = warnings
	return success, nil
}

// renderRequestInJob runs only inside the isolated worker. The parent owns jobDir.
func renderRequestInJob(ctx context.Context, jobDir *isolate.Dir, req Envelope) (*RenderSuccess, *Error) {
	var raw string
	var renderErr *Error
	switch req.Operation {
	case helmRenderOperation:
		raw, renderErr = renderHelm(ctx, jobDir, req)
	case kustomizeRenderOperation:
		raw, renderErr = renderKustomize(ctx, jobDir, req)
	default:
		return nil, validationError("INVALID_REQUEST", "request operation is not supported")
	}
	if renderErr != nil {
		return nil, renderErr
	}
	if ctx.Err() != nil {
		return nil, contextError(ctx)
	}
	tool := "helm"
	version := helmSDKVersion
	if req.Operation == kustomizeRenderOperation {
		tool = "kustomize"
		version = kustomizeSDKVersion
	}
	documents, outputErr := processRenderedManifests(tool, raw)
	if outputErr != nil {
		return nil, outputErr
	}
	return &RenderSuccess{Documents: documents, Warnings: make([]Warning, 0),
		Provenance: Provenance{Tool: tool, Version: version, Rendered: true}}, nil
}

func contextError(ctx context.Context) *Error {
	if errors.Is(ctx.Err(), context.DeadlineExceeded) {
		return &Error{Code: "DEADLINE_EXCEEDED", Message: "render job exceeded its deadline", Retryable: true}
	}
	return &Error{Code: "JOB_CANCELLED", Message: "render job was cancelled", Retryable: true}
}
