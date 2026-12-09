// SPDX-License-Identifier: AGPL-3.0-only
package app

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"os"
	"os/exec"
	"time"

	"k8scnvs.local/helper/internal/isolate"
)

const (
	renderWorkerMode       = "render-worker"
	renderWorkerVersion    = 1
	maxWorkerRequestBytes  = maxRequestBytes + (1 << 20)
	maxWorkerResponseBytes = maxRenderedBytes*6 + (1 << 20)
	workerProcessWaitDelay = time.Second
)

type renderWorkerRequest struct {
	Version int      `json:"version"`
	JobDir  string   `json:"jobDir"`
	Request Envelope `json:"request"`
}

type renderWorkerResponse struct {
	Version int            `json:"version"`
	Success *RenderSuccess `json:"success,omitempty"`
	Error   *Error         `json:"error,omitempty"`
}

var renderWorkerCommand = func() (*exec.Cmd, error) {
	executable, err := os.Executable()
	if err != nil {
		return nil, err
	}
	return exec.Command(executable, renderWorkerMode), nil
}

func renderWorkerEnvironment(jobDir *isolate.Dir) []string {
	environment := []string{
		"HOME=" + jobDir.Root(), "TMPDIR=" + jobDir.Root(), "TMP=" + jobDir.Root(), "TEMP=" + jobDir.Root(), "PATH=",
	}
	if systemRoot := os.Getenv("SystemRoot"); systemRoot != "" {
		environment = append(environment, "SystemRoot="+systemRoot)
	}
	return environment
}

type boundedWorkerOutput struct {
	buffer   bytes.Buffer
	limit    int
	overflow bool
}

func (output *boundedWorkerOutput) Write(content []byte) (int, error) {
	actual := len(content)
	available := output.limit - output.buffer.Len()
	if available > 0 {
		if len(content) > available {
			content = content[:available]
		}
		_, _ = output.buffer.Write(content)
	}
	if actual > available {
		output.overflow = true
	}
	return actual, nil
}

func (output *boundedWorkerOutput) Bytes() []byte { return output.buffer.Bytes() }

func renderRequestWorker(ctx context.Context, jobDir *isolate.Dir, req Envelope) (*RenderSuccess, *Error) {
	workerContext, cancel := context.WithTimeout(ctx, defaultJobDeadline)
	defer cancel()
	payload, err := json.Marshal(renderWorkerRequest{Version: renderWorkerVersion, JobDir: jobDir.Root(), Request: req})
	if err != nil || len(payload) > maxWorkerRequestBytes {
		return nil, validationError("REQUEST_TOO_LARGE", "isolated render request exceeds the transport size limit")
	}
	command, commandErr := renderWorkerCommand()
	if commandErr != nil {
		return nil, validationError("ISOLATION_FAILED", "could not initialize the isolated render worker")
	}
	if command.Env == nil {
		command.Env = renderWorkerEnvironment(jobDir)
	}
	output := &boundedWorkerOutput{limit: maxWorkerResponseBytes}
	command.Stdin = bytes.NewReader(payload)
	command.Stdout = output
	command.Stderr = io.Discard
	command.WaitDelay = workerProcessWaitDelay
	job, startErr := isolate.StartProcessJob(command)
	if startErr != nil {
		return nil, validationError("ISOLATION_FAILED", "could not start the isolated render worker")
	}
	done := make(chan error, 1)
	go func() { done <- job.Wait() }()
	var waitErr error
	select {
	case waitErr = <-done:
	case <-workerContext.Done():
		_ = job.Terminate()
		<-done
		return nil, contextError(workerContext)
	}
	if workerContext.Err() != nil {
		return nil, contextError(workerContext)
	}
	if output.overflow {
		return nil, validationError("OUTPUT_TOO_LARGE", "isolated render worker output exceeds the transport size limit")
	}
	if waitErr != nil {
		return nil, workerProtocolError()
	}
	var response renderWorkerResponse
	if decodeStrictJSON(output.Bytes(), &response) != nil || response.Version != renderWorkerVersion ||
		(response.Success == nil) == (response.Error == nil) {
		return nil, workerProtocolError()
	}
	if response.Error != nil {
		if response.Error.Code == "" || response.Error.Message == "" || len(response.Error.Message) > 1024 {
			return nil, workerProtocolError()
		}
		return nil, response.Error
	}
	if !validWorkerSuccess(response.Success, req.Operation) {
		return nil, workerProtocolError()
	}
	return response.Success, nil
}

func validWorkerSuccess(success *RenderSuccess, operation string) bool {
	expected := Provenance{Tool: "helm", Version: helmSDKVersion, Rendered: true}
	if operation == kustomizeRenderOperation {
		expected = Provenance{Tool: "kustomize", Version: kustomizeSDKVersion, Rendered: true}
	}
	if success == nil || success.Provenance != expected || success.Documents == nil || success.Warnings == nil || len(success.Warnings) != 0 || len(success.Documents) > maxRenderedDocuments {
		return false
	}
	total := 0
	for _, document := range success.Documents {
		if !validRelativeFile(document.FileName) {
			return false
		}
		total += len(document.Source)
		if total > maxRenderedBytes {
			return false
		}
	}
	return true
}

func workerProtocolError() *Error {
	return validationError("RENDER_WORKER_FAILED", "isolated render worker failed safely")
}

// RunRenderWorker is the hidden same-executable worker entry point, never an HTTP route.
func RunRenderWorker(stdin io.Reader, stdout io.Writer) int {
	response := executeRenderWorker(stdin)
	if err := json.NewEncoder(stdout).Encode(response); err != nil {
		return 1
	}
	return 0
}

func executeRenderWorker(stdin io.Reader) (response renderWorkerResponse) {
	response.Version = renderWorkerVersion
	defer func() {
		if recover() != nil {
			response.Success = nil
			response.Error = validationError("RENDER_FAILED", "renderer failed safely")
		}
	}()
	disableHelperNetwork()
	if err := isolate.SetRenderWorkerLimits(); err != nil {
		response.Error = validationError("ISOLATION_FAILED", "could not apply isolated worker resource limits")
		return response
	}
	body, err := io.ReadAll(io.LimitReader(stdin, maxWorkerRequestBytes+1))
	if err != nil || len(body) > maxWorkerRequestBytes {
		response.Error = validationError("INVALID_WORKER_REQUEST", "isolated worker request is invalid or too large")
		return response
	}
	var workerRequest renderWorkerRequest
	if decodeStrictJSON(body, &workerRequest) != nil || workerRequest.Version != renderWorkerVersion {
		response.Error = validationError("INVALID_WORKER_REQUEST", "isolated worker request is invalid or unsupported")
		return response
	}
	if err := ValidateEnvelope(workerRequest.Request); err != nil {
		response.Error = err
		return response
	}
	if workerRequest.Request.Operation == kustomizeRenderOperation {
		if err := preflightKustomize(workerRequest.Request.Files); err != nil {
			response.Error = err
			return response
		}
	}
	jobDir, dirErr := isolate.UseDir(workerRequest.JobDir)
	if dirErr != nil {
		response.Error = validationError("ISOLATION_FAILED", "could not use the supplied isolated render directory")
		return response
	}
	ctx, cancel := context.WithTimeout(context.Background(), defaultJobDeadline)
	defer cancel()
	success, renderErr := renderRequestInJob(ctx, jobDir, workerRequest.Request)
	response.Success = success
	response.Error = renderErr
	return response
}
