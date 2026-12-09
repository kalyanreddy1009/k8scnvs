// SPDX-License-Identifier: AGPL-3.0-only
package clusterapp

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
	"regexp"
	"strings"
	"sync"
	"time"

	"k8s.io/apimachinery/pkg/util/validation"
	"k8scnvs.local/helper/internal/cluster"
	"k8scnvs.local/helper/internal/telemetry"
)

const (
	maxRequestBytes        = 1 << 20
	maxResponseBytes       = 8 << 20
	defaultSnapshotTimeout = 10 * time.Second
	maxActiveSnapshotJobs  = 2
)

var jobIDPattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$`)

type ServerConfig struct {
	Origin                    string
	SessionToken              string
	Port                      int
	SnapshotTimeout           time.Duration
	TelemetryPrometheusURL    string
	TelemetryOpenTelemetryURL string
}

type collectorFunc func(context.Context, string, string, string) (*cluster.Result, *cluster.Error)
type collectorWithCloudExecFunc func(context.Context, string, string, string, *cluster.CloudExecPlan) (*cluster.Result, *cluster.Error)
type prepareCloudExecFunc func(string, string) (*cluster.CloudExecPreparation, *cluster.Error)
type watchFunc func(context.Context, cluster.WatchRequest, func(cluster.WatchEvent) bool) *cluster.Error

type Server struct {
	origin               string
	host                 string
	tokenHash            [sha256.Size]byte
	snapshotTimeout      time.Duration
	collect              collectorFunc
	collectWithCloudExec collectorWithCloudExecFunc
	prepareCloudExec     prepareCloudExecFunc
	watch                watchFunc
	telemetryProviders   map[string]telemetry.Provider
	ai                   *aiService

	mu            sync.Mutex
	active        map[string]context.CancelFunc
	snapshotJobs  int
	watchJobs     int
	telemetryJobs int
	aiJobs        int
}

type healthRequest struct {
	Version int `json:"version"`
}

type contextsRequest struct {
	Version    int    `json:"version"`
	Operation  string `json:"operation"`
	Kubeconfig string `json:"kubeconfig"`
}

type cloudExecPrepareRequest struct {
	Version    int    `json:"version"`
	Kubeconfig string `json:"kubeconfig"`
	Context    string `json:"context,omitempty"`
}

type snapshotRequest struct {
	Version               int                    `json:"version"`
	JobID                 string                 `json:"jobId"`
	Operation             string                 `json:"operation"`
	Kubeconfig            string                 `json:"kubeconfig"`
	Context               string                 `json:"context"`
	Namespace             string                 `json:"namespace,omitempty"`
	CloudExecConfirmation *cluster.CloudExecPlan `json:"cloudExecConfirmation,omitempty"`
}

type disconnectRequest struct {
	Version   int    `json:"version"`
	Operation string `json:"operation"`
}

type errorResponse struct {
	JobID  string         `json:"jobId,omitempty"`
	Status string         `json:"status"`
	Error  *cluster.Error `json:"error"`
}

type snapshotResponse struct {
	JobID      string                     `json:"jobId"`
	Status     string                     `json:"status"`
	Resources  []cluster.ObservedResource `json:"resources"`
	Warnings   []cluster.Warning          `json:"warnings"`
	Provenance cluster.Provenance         `json:"provenance"`
}

func NewServer(config ServerConfig) (*Server, error) {
	if !validBrowserOrigin(config.Origin) {
		return nil, errors.New("origin must be an exact HTTP(S) browser origin")
	}
	if len(config.SessionToken) < 32 || len(config.SessionToken) > 128 || config.Port <= 0 || config.Port > 65535 || config.SnapshotTimeout < 0 {
		return nil, errors.New("invalid cluster helper server configuration")
	}
	timeout := config.SnapshotTimeout
	if timeout == 0 {
		timeout = defaultSnapshotTimeout
	}
	configuredAI, err := newAIServiceFromEnvironment()
	if err != nil {
		return nil, errors.New("invalid AI provider configuration")
	}
	providers := make(map[string]telemetry.Provider, 2)
	for _, configured := range []struct {
		id          string
		destination string
	}{{telemetry.ProviderPrometheus, config.TelemetryPrometheusURL}, {telemetry.ProviderOpenTelemetry, config.TelemetryOpenTelemetryURL}} {
		if configured.destination == "" {
			continue
		}
		provider, err := telemetry.NewPrometheusProvider(configured.id, configured.destination)
		if err != nil {
			return nil, errors.New("invalid telemetry destination")
		}
		providers[configured.id] = provider
	}
	return &Server{
		origin: config.Origin, host: fmt.Sprintf("127.0.0.1:%d", config.Port), tokenHash: sha256.Sum256([]byte(config.SessionToken)),
		snapshotTimeout: timeout, collect: cluster.Collect, collectWithCloudExec: cluster.CollectWithCloudExecConfirmation, prepareCloudExec: cluster.PrepareCloudExec,
		watch: cluster.Watch, telemetryProviders: providers, ai: configuredAI, active: make(map[string]context.CancelFunc),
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
	switch request.URL.Path {
	case "/v1/health", "/v1/cluster/contexts", "/v1/cluster/exec/prepare", "/v1/cluster/snapshot", "/v1/cluster/watch", "/v1/cluster/disconnect", "/v1/telemetry/providers", "/v1/telemetry/query", "/v1/ai/status", "/v1/ai/complete":
	default:
		writeError(writer, http.StatusNotFound, "", failure("NOT_FOUND", "endpoint not found"))
		return
	}
	if request.URL.RawQuery != "" || request.URL.ForceQuery {
		writeError(writer, http.StatusBadRequest, "", failure("INVALID_REQUEST", "query parameters are not supported"))
		return
	}
	if request.Method == http.MethodOptions {
		server.handlePreflight(writer, request)
		return
	}
	if status, err := server.authorize(writer, request); err != nil {
		writeError(writer, status, "", err)
		return
	}
	body, err := readRequestBody(writer, request)
	if err != nil {
		writeError(writer, http.StatusBadRequest, "", err)
		return
	}

	switch request.URL.Path {
	case "/v1/health":
		var payload healthRequest
		if decodeStrictJSON(body, &payload) != nil || payload.Version != 1 {
			writeError(writer, http.StatusBadRequest, "", failure("INVALID_REQUEST", "health request must contain version 1 only"))
			return
		}
		writeJSON(writer, http.StatusOK, map[string]string{"status": "ok"})
	case "/v1/cluster/contexts":
		var payload contextsRequest
		if decodeStrictJSON(body, &payload) != nil || payload.Version != 1 || payload.Operation != "cluster.contexts" {
			writeError(writer, http.StatusBadRequest, "", failure("INVALID_REQUEST", "contexts request version or operation is invalid"))
			return
		}
		contexts, listErr := cluster.ListContexts(payload.Kubeconfig)
		if listErr != nil {
			writeError(writer, errorHTTPStatus(listErr), "", listErr)
			return
		}
		writeJSON(writer, http.StatusOK, map[string][]cluster.Context{"contexts": contexts})
	case "/v1/cluster/exec/prepare":
		var payload cloudExecPrepareRequest
		if decodeStrictJSON(body, &payload) != nil || payload.Version != 1 {
			writeError(writer, http.StatusBadRequest, "", failure("INVALID_REQUEST", "cloud exec prepare request version is invalid"))
			return
		}
		preparation, prepareErr := server.prepareCloudExec(payload.Kubeconfig, payload.Context)
		if prepareErr != nil {
			writeError(writer, errorHTTPStatus(prepareErr), "", prepareErr)
			return
		}
		writeJSON(writer, http.StatusOK, preparation)
	case "/v1/cluster/snapshot":
		server.handleSnapshot(writer, request, body)
	case "/v1/cluster/watch":
		server.handleWatch(writer, request, body)
	case "/v1/telemetry/providers":
		server.handleTelemetryProviders(writer, body)
	case "/v1/telemetry/query":
		server.handleTelemetryQuery(writer, request, body)
	case "/v1/ai/status":
		server.handleAIStatus(writer, body)
	case "/v1/ai/complete":
		server.handleAIComplete(writer, request, body)
	case "/v1/cluster/disconnect":
		var payload disconnectRequest
		if decodeStrictJSON(body, &payload) != nil || payload.Version != 1 || payload.Operation != "cluster.disconnect" {
			writeError(writer, http.StatusBadRequest, "", failure("INVALID_REQUEST", "disconnect request version or operation is invalid"))
			return
		}
		server.mu.Lock()
		for _, cancel := range server.active {
			cancel()
		}
		server.mu.Unlock()
		writeJSON(writer, http.StatusOK, map[string]string{"status": "disconnected"})
	}
}

func (server *Server) handleSnapshot(writer http.ResponseWriter, request *http.Request, body []byte) {
	var payload snapshotRequest
	if decodeStrictJSON(body, &payload) != nil || payload.Version != 1 || payload.Operation != "cluster.snapshot" || !jobIDPattern.MatchString(payload.JobID) || payload.Context == "" ||
		(payload.Namespace != "" && len(validation.IsDNS1123Label(payload.Namespace)) != 0) {
		writeError(writer, http.StatusBadRequest, payload.JobID, failure("INVALID_REQUEST", "snapshot request version, id, operation, context, or namespace is invalid"))
		return
	}
	ctx, cancel := context.WithTimeout(request.Context(), server.snapshotTimeout)
	defer cancel()
	server.mu.Lock()
	if _, exists := server.active[payload.JobID]; exists {
		server.mu.Unlock()
		writeError(writer, http.StatusConflict, payload.JobID, failure("JOB_CONFLICT", "cluster jobId is already active"))
		return
	}
	if server.snapshotJobs >= maxActiveSnapshotJobs {
		server.mu.Unlock()
		writeError(writer, http.StatusTooManyRequests, payload.JobID, failure("SNAPSHOT_LIMIT", "at most two active snapshot jobs are allowed"))
		return
	}
	server.active[payload.JobID] = cancel
	server.snapshotJobs++
	server.mu.Unlock()
	defer func() {
		server.mu.Lock()
		delete(server.active, payload.JobID)
		server.snapshotJobs--
		server.mu.Unlock()
	}()

	var result *cluster.Result
	var collectErr *cluster.Error
	if payload.CloudExecConfirmation == nil {
		result, collectErr = server.collect(ctx, payload.Kubeconfig, payload.Context, payload.Namespace)
	} else {
		result, collectErr = server.collectWithCloudExec(ctx, payload.Kubeconfig, payload.Context, payload.Namespace, payload.CloudExecConfirmation)
	}
	if ctx.Err() != nil {
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			collectErr = &cluster.Error{Code: "DEADLINE_EXCEEDED", Message: "cluster collection exceeded the server deadline", Retryable: true}
		} else {
			collectErr = &cluster.Error{Code: "DISCONNECTED", Message: "cluster session disconnected", Retryable: true}
		}
	}
	if collectErr != nil {
		writeError(writer, errorHTTPStatus(collectErr), payload.JobID, collectErr)
		return
	}
	if result == nil {
		writeError(writer, http.StatusInternalServerError, payload.JobID, failure("COLLECTION_FAILED", "cluster collector returned no result"))
		return
	}
	if result.Resources == nil {
		result.Resources = []cluster.ObservedResource{}
	}
	if result.Warnings == nil {
		result.Warnings = []cluster.Warning{}
	}
	writeJSON(writer, http.StatusOK, snapshotResponse{JobID: payload.JobID, Status: "complete", Resources: result.Resources, Warnings: result.Warnings, Provenance: result.Provenance})
}

func (server *Server) handlePreflight(writer http.ResponseWriter, request *http.Request) {
	if request.Host != server.host {
		writeError(writer, http.StatusForbidden, "", failure("FORBIDDEN", "loopback Host header is invalid"))
		return
	}
	origins := request.Header.Values("Origin")
	if len(origins) != 1 || origins[0] != server.origin {
		writeError(writer, http.StatusForbidden, "", failure("FORBIDDEN", "Origin header is invalid"))
		return
	}
	methods := request.Header.Values("Access-Control-Request-Method")
	if len(methods) != 1 || methods[0] != http.MethodPost || !validPreflightHeaders(request.Header.Values("Access-Control-Request-Headers")) {
		writeError(writer, http.StatusBadRequest, "", failure("INVALID_PREFLIGHT", "preflight must request exactly POST and the two supported headers"))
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

func (server *Server) authorize(writer http.ResponseWriter, request *http.Request) (int, *cluster.Error) {
	if request.Method != http.MethodPost {
		return http.StatusMethodNotAllowed, failure("METHOD_NOT_ALLOWED", "only POST is allowed")
	}
	if request.Host != server.host {
		return http.StatusForbidden, failure("FORBIDDEN", "loopback Host header is invalid")
	}
	origins := request.Header.Values("Origin")
	if len(origins) != 1 || origins[0] != server.origin {
		return http.StatusForbidden, failure("FORBIDDEN", "Origin header is invalid")
	}
	writer.Header().Set("Access-Control-Allow-Origin", server.origin)
	writer.Header().Set("Vary", "Origin")
	tokens := request.Header.Values("X-K8scnvs-Session")
	if len(tokens) != 1 {
		return http.StatusUnauthorized, failure("UNAUTHORIZED", "session authentication failed")
	}
	provided := sha256.Sum256([]byte(tokens[0]))
	if subtle.ConstantTimeCompare(provided[:], server.tokenHash[:]) != 1 {
		return http.StatusUnauthorized, failure("UNAUTHORIZED", "session authentication failed")
	}
	contentTypes := request.Header.Values("Content-Type")
	if len(contentTypes) != 1 || contentTypes[0] != "application/json" {
		return http.StatusUnsupportedMediaType, failure("INVALID_CONTENT_TYPE", "Content-Type must be application/json")
	}
	return 0, nil
}

func readRequestBody(writer http.ResponseWriter, request *http.Request) ([]byte, *cluster.Error) {
	reader := http.MaxBytesReader(writer, request.Body, maxRequestBytes)
	body, err := io.ReadAll(reader)
	if err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			return nil, failure("REQUEST_TOO_LARGE", "request exceeds the 1 MiB transport size limit")
		}
		return nil, failure("INVALID_REQUEST", "request body could not be read")
	}
	return body, nil
}

func decodeStrictJSON(body []byte, destination any) *cluster.Error {
	trimmed := bytes.TrimSpace(body)
	if len(trimmed) == 0 || trimmed[0] != '{' {
		return failure("INVALID_REQUEST", "request body must be one JSON object")
	}
	decoder := json.NewDecoder(bytes.NewReader(trimmed))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(destination); err != nil {
		return failure("INVALID_REQUEST", "request JSON is invalid or contains unknown fields")
	}
	var trailing any
	if err := decoder.Decode(&trailing); !errors.Is(err, io.EOF) {
		return failure("INVALID_REQUEST", "request body must contain exactly one JSON object")
	}
	return nil
}

func failure(code, message string) *cluster.Error {
	return &cluster.Error{Code: code, Message: message}
}

func errorHTTPStatus(err *cluster.Error) int {
	switch err.Code {
	case "DEADLINE_EXCEEDED", "CLOUD_EXEC_TIMEOUT":
		return http.StatusGatewayTimeout
	case "DISCONNECTED", "REQUEST_CANCELLED":
		return 499
	case "JOB_CONFLICT":
		return http.StatusConflict
	case "WATCH_LIMIT":
		return http.StatusTooManyRequests
	case "CLUSTER_UNAUTHORIZED", "TELEMETRY_UNAUTHORIZED":
		return http.StatusForbidden
	case "CLUSTER_UNAVAILABLE", "TELEMETRY_UNAVAILABLE", "CLOUD_EXEC_FAILED":
		return http.StatusBadGateway
	case "TELEMETRY_LIMIT":
		return http.StatusUnprocessableEntity
	case "INVALID_REQUEST", "INVALID_KUBECONFIG", "UNKNOWN_CONTEXT", "INVALID_NAMESPACE", "REQUEST_TOO_LARGE", "CLOUD_EXEC_INVALID":
		return http.StatusBadRequest
	case "RESPONSE_TOO_LARGE", "COLLECTION_FAILED":
		return http.StatusInternalServerError
	default:
		return http.StatusUnprocessableEntity
	}
}

func writeError(writer http.ResponseWriter, status int, jobID string, err *cluster.Error) {
	writeJSON(writer, status, errorResponse{JobID: jobID, Status: "failed", Error: err})
}

func writeJSON(writer http.ResponseWriter, status int, payload any) {
	body, err := json.Marshal(payload)
	if err != nil {
		status = http.StatusInternalServerError
		body, _ = json.Marshal(errorResponse{Status: "failed", Error: failure("RESPONSE_ENCODING_FAILED", "response could not be encoded safely")})
	}
	if len(body)+1 > maxResponseBytes {
		status = http.StatusInternalServerError
		body, _ = json.Marshal(errorResponse{Status: "failed", Error: failure("RESPONSE_TOO_LARGE", "response exceeds the 8 MiB transport size limit")})
	}
	writer.Header().Set("Content-Type", "application/json")
	writer.Header().Set("Cache-Control", "no-store")
	writer.Header().Set("X-Content-Type-Options", "nosniff")
	writer.WriteHeader(status)
	_, _ = writer.Write(append(body, '\n'))
}
