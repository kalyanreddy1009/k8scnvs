// SPDX-License-Identifier: AGPL-3.0-only
package app

import (
	"bytes"
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

const (
	maxRequestBytes      = maxSourceBytes + 2<<20
	defaultJobDeadline   = 10 * time.Second
	retainedTerminalJobs = 16
)

type ServerConfig struct {
	Origin       string
	SessionToken string
	Port         int
	JobDeadline  time.Duration
}

type Server struct {
	origin      string
	host        string
	tokenHash   [sha256.Size]byte
	jobDeadline time.Duration
	slots       chan struct{}
	renderFunc  func(context.Context, Envelope) (*RenderSuccess, *Error)

	mu       sync.Mutex
	jobs     map[string]*renderJob
	pending  int
	terminal []string
}

type renderJob struct {
	id     string
	state  string
	cancel context.CancelFunc
	done   chan struct{}
	result jobResult
}

type jobResult struct {
	success *RenderSuccess
	err     *Error
}

type healthRequest struct {
	Version int `json:"version"`
}

type jobRequest struct {
	Version   int    `json:"version"`
	JobID     string `json:"jobId"`
	Operation string `json:"operation"`
}

func NewServer(config ServerConfig) (*Server, error) {
	if !validBrowserOrigin(config.Origin) {
		return nil, errors.New("origin must be an exact HTTP(S) browser origin")
	}
	if len(config.SessionToken) < 32 || len(config.SessionToken) > 128 {
		return nil, errors.New("session token must contain 32 to 128 bytes")
	}
	if config.Port <= 0 || config.Port > 65535 {
		return nil, errors.New("a bound loopback port is required")
	}
	if config.JobDeadline < 0 {
		return nil, errors.New("job deadline cannot be negative")
	}
	deadline := config.JobDeadline
	if deadline == 0 {
		deadline = defaultJobDeadline
	}
	return &Server{
		origin: config.Origin, host: fmt.Sprintf("127.0.0.1:%d", config.Port),
		tokenHash: sha256.Sum256([]byte(config.SessionToken)), jobDeadline: deadline,
		slots: make(chan struct{}, 2), renderFunc: renderRequest, jobs: make(map[string]*renderJob),
	}, nil
}

func validBrowserOrigin(origin string) bool {
	parsed, err := url.Parse(origin)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" || parsed.User != nil {
		return false
	}
	return parsed.Path == "" && parsed.RawQuery == "" && parsed.Fragment == "" && origin == parsed.Scheme+"://"+parsed.Host
}

func (server *Server) ServeHTTP(writer http.ResponseWriter, request *http.Request) {
	disableHelperNetwork()
	switch request.URL.Path {
	case "/v1/health", "/v1/render/helm", "/v1/render/kustomize", "/v1/jobs/status", "/v1/jobs/cancel":
	default:
		writeError(writer, http.StatusNotFound, "", "failed", validationError("NOT_FOUND", "endpoint not found"))
		return
	}
	if request.Method == http.MethodOptions {
		server.handlePreflight(writer, request)
		return
	}
	if status, err := server.authorize(writer, request); err != nil {
		writeError(writer, status, "", "failed", err)
		return
	}
	body, err := readRequestBody(writer, request)
	if err != nil {
		writeError(writer, http.StatusBadRequest, "", "failed", err)
		return
	}
	switch request.URL.Path {
	case "/v1/health":
		var payload healthRequest
		if err := decodeStrictJSON(body, &payload); err != nil {
			writeError(writer, http.StatusBadRequest, "", "failed", err)
			return
		}
		if payload.Version != 1 {
			writeError(writer, http.StatusBadRequest, "", "failed", validationError("INVALID_REQUEST", "health request version must be 1"))
			return
		}
		writeJSON(writer, http.StatusOK, map[string]string{"status": "ok"})
	case "/v1/render/helm", "/v1/render/kustomize":
		var envelope Envelope
		if err := decodeStrictJSON(body, &envelope); err != nil {
			writeError(writer, http.StatusBadRequest, "", "failed", err)
			return
		}
		expectedOperation := helmRenderOperation
		if request.URL.Path == "/v1/render/kustomize" {
			expectedOperation = kustomizeRenderOperation
		}
		if envelope.Operation != expectedOperation {
			writeError(writer, http.StatusBadRequest, envelope.JobID, "failed", validationError("INVALID_REQUEST", "operation does not match the render endpoint"))
			return
		}
		if err := ValidateEnvelope(envelope); err != nil {
			writeError(writer, http.StatusBadRequest, envelope.JobID, "failed", err)
			return
		}
		result := server.submit(request.Context(), envelope)
		writeJobResult(writer, envelope.JobID, result)
	case "/v1/jobs/status", "/v1/jobs/cancel":
		var payload jobRequest
		if err := decodeStrictJSON(body, &payload); err != nil {
			writeError(writer, http.StatusBadRequest, "", "failed", err)
			return
		}
		expectedOperation := "job.status"
		if request.URL.Path == "/v1/jobs/cancel" {
			expectedOperation = "job.cancel"
		}
		if payload.Version != 1 || !jobIDPattern.MatchString(payload.JobID) || payload.Operation != expectedOperation {
			writeError(writer, http.StatusBadRequest, payload.JobID, "failed", validationError("INVALID_REQUEST", "job request version, id, or operation is invalid"))
			return
		}
		if expectedOperation == "job.cancel" {
			server.cancelJob(writer, payload.JobID)
			return
		}
		server.jobStatus(writer, payload.JobID)
	}
}

func (server *Server) handlePreflight(writer http.ResponseWriter, request *http.Request) {
	if request.Host != server.host {
		writeError(writer, http.StatusForbidden, "", "failed", validationError("FORBIDDEN", "loopback Host header is invalid"))
		return
	}
	origins := request.Header.Values("Origin")
	if len(origins) != 1 || origins[0] != server.origin {
		writeError(writer, http.StatusForbidden, "", "failed", validationError("FORBIDDEN", "Origin header is invalid"))
		return
	}
	methods := request.Header.Values("Access-Control-Request-Method")
	if len(methods) != 1 || methods[0] != http.MethodPost {
		writeError(writer, http.StatusBadRequest, "", "failed", validationError("INVALID_PREFLIGHT", "Access-Control-Request-Method must be POST"))
		return
	}
	if !validPreflightHeaders(request.Header.Values("Access-Control-Request-Headers")) {
		writeError(writer, http.StatusBadRequest, "", "failed", validationError("INVALID_PREFLIGHT", "preflight requested unsupported headers"))
		return
	}
	writer.Header().Set("Access-Control-Allow-Origin", server.origin)
	writer.Header().Set("Access-Control-Allow-Methods", http.MethodPost)
	writer.Header().Set("Access-Control-Allow-Headers", "Content-Type, X-K8scnvs-Session")
	writer.Header().Set("Access-Control-Max-Age", "300")
	writer.Header().Set("Vary", "Origin")
	writer.WriteHeader(http.StatusNoContent)
}

func validPreflightHeaders(values []string) bool {
	seen := make(map[string]bool, 2)
	for _, value := range values {
		for _, item := range strings.Split(value, ",") {
			name := strings.ToLower(strings.TrimSpace(item))
			if (name != "content-type" && name != "x-k8scnvs-session") || seen[name] {
				return false
			}
			seen[name] = true
		}
	}
	return len(seen) == 2
}

func (server *Server) authorize(writer http.ResponseWriter, request *http.Request) (int, *Error) {
	if request.Method != http.MethodPost {
		return http.StatusMethodNotAllowed, validationError("METHOD_NOT_ALLOWED", "only POST is allowed")
	}
	if request.Host != server.host {
		return http.StatusForbidden, validationError("FORBIDDEN", "loopback Host header is invalid")
	}
	origins := request.Header.Values("Origin")
	if len(origins) != 1 || origins[0] != server.origin {
		return http.StatusForbidden, validationError("FORBIDDEN", "Origin header is invalid")
	}
	writer.Header().Set("Access-Control-Allow-Origin", server.origin)
	writer.Header().Set("Vary", "Origin")
	tokens := request.Header.Values("X-K8scnvs-Session")
	if len(tokens) != 1 {
		return http.StatusUnauthorized, validationError("UNAUTHORIZED", "session authentication failed")
	}
	provided := sha256.Sum256([]byte(tokens[0]))
	if subtle.ConstantTimeCompare(provided[:], server.tokenHash[:]) != 1 {
		return http.StatusUnauthorized, validationError("UNAUTHORIZED", "session authentication failed")
	}
	contentTypes := request.Header.Values("Content-Type")
	if len(contentTypes) != 1 || contentTypes[0] != "application/json" {
		return http.StatusUnsupportedMediaType, validationError("INVALID_CONTENT_TYPE", "Content-Type must be application/json")
	}
	return 0, nil
}

func readRequestBody(writer http.ResponseWriter, request *http.Request) ([]byte, *Error) {
	reader := http.MaxBytesReader(writer, request.Body, maxRequestBytes)
	body, err := io.ReadAll(reader)
	if err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			return nil, validationError("REQUEST_TOO_LARGE", "request exceeds the transport size limit")
		}
		return nil, validationError("INVALID_REQUEST", "request body could not be read")
	}
	return body, nil
}

func decodeStrictJSON(body []byte, destination interface{}) *Error {
	if len(bytes.TrimSpace(body)) == 0 || bytes.TrimSpace(body)[0] != '{' {
		return validationError("INVALID_REQUEST", "request body must be one JSON object")
	}
	decoder := json.NewDecoder(bytes.NewReader(body))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(destination); err != nil {
		return validationError("INVALID_REQUEST", "request JSON is invalid or contains unknown fields")
	}
	var trailing interface{}
	if err := decoder.Decode(&trailing); !errors.Is(err, io.EOF) {
		return validationError("INVALID_REQUEST", "request body must contain exactly one JSON object")
	}
	return nil
}

func (server *Server) submit(requestContext context.Context, envelope Envelope) jobResult {
	server.mu.Lock()
	if _, exists := server.jobs[envelope.JobID]; exists {
		server.mu.Unlock()
		return jobResult{err: validationError("JOB_CONFLICT", "jobId is already in use")}
	}
	if server.pending >= 10 {
		server.mu.Unlock()
		return jobResult{err: &Error{Code: "QUEUE_FULL", Message: "render job queue is full", Retryable: true}}
	}
	ctx, cancel := context.WithTimeout(requestContext, server.jobDeadline)
	job := &renderJob{id: envelope.JobID, state: "queued", cancel: cancel, done: make(chan struct{})}
	server.jobs[job.id] = job
	server.pending++
	server.mu.Unlock()
	go server.runJob(ctx, job, envelope)
	select {
	case <-job.done:
		return job.result
	case <-requestContext.Done():
		job.cancel()
		<-job.done
		return job.result
	}
}

func (server *Server) runJob(ctx context.Context, job *renderJob, envelope Envelope) {
	select {
	case server.slots <- struct{}{}:
	case <-ctx.Done():
		server.finishJob(job, jobResult{err: contextError(ctx)})
		return
	}
	defer func() { <-server.slots }()
	server.mu.Lock()
	job.state = "running"
	server.mu.Unlock()
	result := server.callRenderer(ctx, envelope)
	if ctx.Err() != nil {
		result = jobResult{err: contextError(ctx)}
	}
	server.finishJob(job, result)
}

func (server *Server) callRenderer(ctx context.Context, envelope Envelope) (result jobResult) {
	defer func() {
		if recover() != nil {
			result = jobResult{err: validationError("RENDER_FAILED", "renderer failed safely")}
		}
	}()
	success, err := server.renderFunc(ctx, envelope)
	return jobResult{success: success, err: err}
}

func (server *Server) finishJob(job *renderJob, result jobResult) {
	job.cancel()
	server.mu.Lock()
	job.result = result
	switch {
	case result.err == nil:
		job.state = "complete"
	case result.err.Code == "JOB_CANCELLED":
		job.state = "cancelled"
	default:
		job.state = "failed"
	}
	server.pending--
	server.terminal = append(server.terminal, job.id)
	if len(server.terminal) > retainedTerminalJobs {
		oldest := server.terminal[0]
		server.terminal = server.terminal[1:]
		delete(server.jobs, oldest)
	}
	close(job.done)
	server.mu.Unlock()
}

func (server *Server) jobStatus(writer http.ResponseWriter, id string) {
	server.mu.Lock()
	job := server.jobs[id]
	if job == nil {
		server.mu.Unlock()
		writeError(writer, http.StatusNotFound, id, "failed", validationError("JOB_NOT_FOUND", "job was not found"))
		return
	}
	if job.state == "queued" || job.state == "running" {
		state := job.state
		server.mu.Unlock()
		writeJSON(writer, http.StatusOK, map[string]string{"jobId": id, "status": state})
		return
	}
	result := job.result
	server.mu.Unlock()
	writeJobResult(writer, id, result)
}

func (server *Server) cancelJob(writer http.ResponseWriter, id string) {
	server.mu.Lock()
	job := server.jobs[id]
	if job == nil {
		server.mu.Unlock()
		writeError(writer, http.StatusNotFound, id, "failed", validationError("JOB_NOT_FOUND", "job was not found"))
		return
	}
	if job.state == "queued" || job.state == "running" {
		job.cancel()
	}
	done := job.done
	server.mu.Unlock()
	<-done
	writeJobResult(writer, id, job.result)
}

func writeJobResult(writer http.ResponseWriter, id string, result jobResult) {
	if result.err != nil {
		status := "failed"
		if result.err.Code == "JOB_CANCELLED" {
			status = "cancelled"
		}
		writeError(writer, errorHTTPStatus(result.err), id, status, result.err)
		return
	}
	if result.success == nil {
		writeError(writer, http.StatusInternalServerError, id, "failed", validationError("RENDER_FAILED", "renderer returned no result"))
		return
	}
	writeJSON(writer, http.StatusOK, successResponse{JobID: id, Status: "complete", RenderSuccess: *result.success})
}

func errorHTTPStatus(err *Error) int {
	switch err.Code {
	case "DEADLINE_EXCEEDED":
		return http.StatusGatewayTimeout
	case "JOB_CANCELLED":
		return 499
	case "QUEUE_FULL":
		return http.StatusTooManyRequests
	case "JOB_CONFLICT":
		return http.StatusConflict
	case "JOB_NOT_FOUND":
		return http.StatusNotFound
	case "INVALID_REQUEST", "INVALID_JOB_ID", "INVALID_OPTIONS", "INVALID_PATH", "TOO_MANY_FILES", "FILE_TOO_LARGE", "REQUEST_TOO_LARGE":
		return http.StatusBadRequest
	case "ISOLATION_FAILED", "CLEANUP_FAILED", "RENDER_FAILED", "RENDER_WORKER_FAILED", "INVALID_WORKER_REQUEST":
		return http.StatusInternalServerError
	default:
		return http.StatusUnprocessableEntity
	}
}

func writeError(writer http.ResponseWriter, httpStatus int, jobID, status string, err *Error) {
	writeJSON(writer, httpStatus, errorResponse{JobID: jobID, Status: status, Error: err})
}

func writeJSON(writer http.ResponseWriter, status int, payload interface{}) {
	writer.Header().Set("Content-Type", "application/json")
	writer.Header().Set("Cache-Control", "no-store")
	writer.Header().Set("X-Content-Type-Options", "nosniff")
	writer.WriteHeader(status)
	_ = json.NewEncoder(writer).Encode(payload)
}
