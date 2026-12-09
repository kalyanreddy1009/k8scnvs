// SPDX-License-Identifier: AGPL-3.0-only
package clusterapp

import (
	"context"
	"errors"
	"net/http"
	"time"

	"k8scnvs.local/helper/internal/cluster"
	"k8scnvs.local/helper/internal/telemetry"
)

const (
	telemetryQueryTimeout  = 5 * time.Second
	maxActiveTelemetryJobs = 2
)

type telemetryProvidersRequest struct {
	Version   int    `json:"version"`
	Operation string `json:"operation"`
}

type telemetryQueryRequest struct {
	Version      int    `json:"version"`
	JobID        string `json:"jobId"`
	Operation    string `json:"operation"`
	Provider     string `json:"provider"`
	Query        string `json:"query"`
	RangeSeconds int    `json:"rangeSeconds"`
	StepSeconds  int    `json:"stepSeconds"`
}

func (server *Server) handleTelemetryProviders(writer http.ResponseWriter, body []byte) {
	var payload telemetryProvidersRequest
	if decodeStrictJSON(body, &payload) != nil || payload.Version != 1 || payload.Operation != "telemetry.providers" {
		writeError(writer, http.StatusBadRequest, "", failure("INVALID_REQUEST", "telemetry providers request version or operation is invalid"))
		return
	}
	providers := make([]telemetry.ProviderInfo, 0, len(server.telemetryProviders))
	for _, id := range []string{telemetry.ProviderPrometheus, telemetry.ProviderOpenTelemetry} {
		if provider, exists := server.telemetryProviders[id]; exists {
			providers = append(providers, telemetry.ProviderInfo{ID: provider.ID(), Destination: provider.Destination()})
		}
	}
	writeJSON(writer, http.StatusOK, map[string][]telemetry.ProviderInfo{"providers": providers})
}

func (server *Server) handleTelemetryQuery(writer http.ResponseWriter, request *http.Request, body []byte) {
	var payload telemetryQueryRequest
	if decodeStrictJSON(body, &payload) != nil || payload.Version != 1 || payload.Operation != "telemetry.query" || !jobIDPattern.MatchString(payload.JobID) {
		writeError(writer, http.StatusBadRequest, payload.JobID, failure("INVALID_REQUEST", "telemetry query request version, id, or operation is invalid"))
		return
	}
	provider, exists := server.telemetryProviders[payload.Provider]
	if !exists {
		writeError(writer, http.StatusBadRequest, payload.JobID, failure("INVALID_REQUEST", "telemetry provider is not startup-approved"))
		return
	}
	query, err := telemetry.NormalizeQueryRequest(telemetry.QueryRequest{Query: payload.Query, RangeSeconds: payload.RangeSeconds, StepSeconds: payload.StepSeconds})
	if err != nil {
		writeError(writer, telemetryErrorHTTPStatus(err), payload.JobID, sanitizedTelemetryError(err))
		return
	}
	ctx, cancel := context.WithTimeout(request.Context(), telemetryQueryTimeout)
	defer cancel()
	server.mu.Lock()
	if _, exists := server.active[payload.JobID]; exists {
		server.mu.Unlock()
		writeError(writer, http.StatusConflict, payload.JobID, failure("JOB_CONFLICT", "cluster jobId is already active"))
		return
	}
	if server.telemetryJobs >= maxActiveTelemetryJobs {
		server.mu.Unlock()
		writeError(writer, http.StatusTooManyRequests, payload.JobID, failure("TELEMETRY_LIMIT", "at most two active telemetry jobs are allowed"))
		return
	}
	server.active[payload.JobID] = cancel
	server.telemetryJobs++
	server.mu.Unlock()
	defer func() {
		server.mu.Lock()
		delete(server.active, payload.JobID)
		server.telemetryJobs--
		server.mu.Unlock()
	}()

	result, queryErr := provider.Query(ctx, query)
	if ctx.Err() != nil {
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			queryErr = &telemetry.Error{Code: "TELEMETRY_UNAVAILABLE", Retryable: true}
		} else {
			writeError(writer, 499, payload.JobID, &cluster.Error{Code: "DISCONNECTED", Message: "cluster session disconnected", Retryable: true})
			return
		}
	}
	if queryErr != nil {
		writeError(writer, telemetryErrorHTTPStatus(queryErr), payload.JobID, sanitizedTelemetryError(queryErr))
		return
	}
	if result == nil || (result.ResultType != "vector" && result.ResultType != "matrix") || (result.Status != "complete" && result.Status != "partial") {
		writeError(writer, http.StatusBadGateway, payload.JobID, sanitizedTelemetryError(nil))
		return
	}
	if result.Series == nil {
		result.Series = []telemetry.Series{}
	}
	if result.Warnings == nil {
		result.Warnings = []telemetry.Warning{}
	}
	writeJSON(writer, http.StatusOK, telemetry.QueryResponse{
		JobID: payload.JobID, Status: result.Status, Provider: provider.ID(), ResultType: result.ResultType,
		Series: result.Series, Warnings: result.Warnings, Provenance: result.Provenance,
	})
}

func telemetryErrorHTTPStatus(err error) int {
	var providerErr *telemetry.Error
	if errors.As(err, &providerErr) {
		switch providerErr.Code {
		case "INVALID_REQUEST":
			return http.StatusBadRequest
		case "TELEMETRY_UNAUTHORIZED":
			return http.StatusForbidden
		case "TELEMETRY_LIMIT":
			return http.StatusUnprocessableEntity
		}
	}
	return http.StatusBadGateway
}

func sanitizedTelemetryError(err error) *cluster.Error {
	var providerErr *telemetry.Error
	if errors.As(err, &providerErr) {
		switch providerErr.Code {
		case "INVALID_REQUEST":
			return failure("INVALID_REQUEST", "telemetry query parameters are invalid")
		case "TELEMETRY_UNAUTHORIZED":
			return failure("TELEMETRY_UNAUTHORIZED", "telemetry provider rejected the query as unauthorized")
		case "TELEMETRY_LIMIT":
			return failure("TELEMETRY_LIMIT", "telemetry query or response exceeds a safe limit")
		}
	}
	return &cluster.Error{Code: "TELEMETRY_UNAVAILABLE", Message: "telemetry provider is unavailable or returned an invalid response", Retryable: true}
}
