// SPDX-License-Identifier: AGPL-3.0-only
package clusterapp

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"time"

	"k8s.io/apimachinery/pkg/util/validation"
	"k8scnvs.local/helper/internal/cluster"
)

const (
	maxWatchEventBytes        = cluster.MaxWatchEventBytes
	maxWatchConnectionBytes   = 9 << 20
	maxWatchQueue             = 256
	maxWatchEvents            = 1024
	maxActiveWatchJobs        = 2
	watchTerminalReserve      = 512
	defaultWatchWriteDeadline = 5 * time.Second
)

var errWatchStreamClosed = errors.New("watch stream closed")

type watchRequest struct {
	Version               int                    `json:"version"`
	JobID                 string                 `json:"jobId"`
	Operation             string                 `json:"operation"`
	Kubeconfig            string                 `json:"kubeconfig"`
	Context               string                 `json:"context"`
	Namespace             string                 `json:"namespace,omitempty"`
	ResourceVersions      map[string]string      `json:"resourceVersions"`
	CloudExecConfirmation *cluster.CloudExecPlan `json:"cloudExecConfirmation,omitempty"`
}

type watchStreamWriter struct {
	writer              http.ResponseWriter
	flusher             http.Flusher
	jobID               string
	maxEventBytes       int
	maxConnectionBytes  int
	maxEvents           int
	writeDeadline       time.Duration
	connectionByteCount int
	eventCount          int
}

func newWatchStreamWriter(writer http.ResponseWriter, flusher http.Flusher, jobID string) *watchStreamWriter {
	return &watchStreamWriter{writer: writer, flusher: flusher, jobID: jobID, maxEventBytes: maxWatchEventBytes, maxConnectionBytes: maxWatchConnectionBytes, maxEvents: maxWatchEvents, writeDeadline: defaultWatchWriteDeadline}
}

func (server *Server) handleWatch(writer http.ResponseWriter, request *http.Request, body []byte) {
	var payload watchRequest
	if decodeStrictJSON(body, &payload) != nil || payload.Version != 1 || payload.Operation != "cluster.watch" || !jobIDPattern.MatchString(payload.JobID) || payload.Context == "" ||
		(payload.Namespace != "" && len(validation.IsDNS1123Label(payload.Namespace)) != 0) || payload.ResourceVersions == nil {
		writeError(writer, http.StatusBadRequest, payload.JobID, failure("INVALID_REQUEST", "watch request version, id, operation, context, namespace, or resourceVersions is invalid"))
		return
	}
	if validationErr := cluster.ValidateWatchResourceVersions(payload.ResourceVersions); validationErr != nil {
		writeError(writer, http.StatusBadRequest, payload.JobID, validationErr)
		return
	}
	flusher, ok := writer.(http.Flusher)
	if !ok {
		writeError(writer, http.StatusInternalServerError, payload.JobID, failure("WATCH_FAILED", "watch streaming is unavailable"))
		return
	}
	ctx, cancel := context.WithCancel(request.Context())
	server.mu.Lock()
	if _, exists := server.active[payload.JobID]; exists {
		server.mu.Unlock()
		cancel()
		writeError(writer, http.StatusConflict, payload.JobID, failure("JOB_CONFLICT", "cluster jobId is already active"))
		return
	}
	if server.watchJobs >= maxActiveWatchJobs {
		server.mu.Unlock()
		cancel()
		writeError(writer, http.StatusTooManyRequests, payload.JobID, failure("WATCH_LIMIT", "at most two active watch jobs are allowed"))
		return
	}
	server.active[payload.JobID] = cancel
	server.watchJobs++
	server.mu.Unlock()

	queue := make(chan cluster.WatchEvent, maxWatchQueue)
	watchDone := make(chan struct{})
	go func() {
		defer close(watchDone)
		defer close(queue)
		watchErr := server.watch(ctx, cluster.WatchRequest{Kubeconfig: payload.Kubeconfig, Context: payload.Context, Namespace: payload.Namespace, ResourceVersions: payload.ResourceVersions, CloudExecConfirmation: payload.CloudExecConfirmation}, func(event cluster.WatchEvent) bool {
			select {
			case queue <- event:
				return true
			case <-ctx.Done():
				return false
			}
		})
		if watchErr != nil && ctx.Err() == nil {
			select {
			case queue <- cluster.WatchEvent{Type: "ERROR", ObservedAt: time.Now().UTC().Format(time.RFC3339Nano), Error: watchErr}:
			case <-ctx.Done():
			}
		}
	}()
	defer func() {
		cancel()
		<-watchDone
		server.mu.Lock()
		delete(server.active, payload.JobID)
		server.watchJobs--
		server.mu.Unlock()
	}()

	writer.Header().Set("Content-Type", "application/x-ndjson")
	writer.Header().Set("Cache-Control", "no-store")
	writer.Header().Set("X-Content-Type-Options", "nosniff")
	writer.Header().Set("Connection", "close")
	_ = http.NewResponseController(writer).SetWriteDeadline(time.Time{})
	stream := newWatchStreamWriter(writer, flusher, payload.JobID)
	writer.WriteHeader(http.StatusOK)
	flusher.Flush()
	for {
		select {
		case event, open := <-queue:
			if !open {
				return
			}
			event.JobID = payload.JobID
			if event.ObservedAt == "" {
				event.ObservedAt = time.Now().UTC().Format(time.RFC3339Nano)
			}
			if err := stream.write(event); err != nil {
				return
			}
		case <-ctx.Done():
			return
		}
	}
}

func (writer *watchStreamWriter) write(event cluster.WatchEvent) error {
	body, err := json.Marshal(event)
	if err != nil {
		return writer.terminal("WATCH_ENCODING_FAILED", "watch event could not be encoded safely")
	}
	if len(body)+1 > writer.maxEventBytes {
		return writer.terminal("WATCH_EVENT_TOO_LARGE", "watch event exceeds the 1 MiB event size limit")
	}
	// Keep one slot for a terminal error so the stream never exceeds its event cap.
	if writer.eventCount >= writer.maxEvents-1 {
		return writer.terminal("WATCH_EVENT_LIMIT", "watch job reached the 1024 event limit")
	}
	// Reserve enough room to report the connection cap without crossing it.
	if writer.connectionByteCount+len(body)+1+watchTerminalReserve > writer.maxConnectionBytes {
		return writer.terminal("WATCH_CONNECTION_LIMIT", "watch connection reached the 9 MiB stream limit")
	}
	return writer.writeBody(body)
}

func (writer *watchStreamWriter) terminal(code, message string) error {
	body, _ := json.Marshal(cluster.WatchEvent{JobID: writer.jobID, Type: "ERROR", ObservedAt: time.Now().UTC().Format(time.RFC3339Nano), Error: &cluster.Error{Code: code, Message: message}})
	if writer.connectionByteCount+len(body)+1 <= writer.maxConnectionBytes && writer.eventCount < writer.maxEvents {
		if err := writer.writeBody(body); err != nil {
			return err
		}
	}
	return errWatchStreamClosed
}

func (writer *watchStreamWriter) writeBody(body []byte) error {
	controller := http.NewResponseController(writer.writer)
	if writer.writeDeadline > 0 {
		_ = controller.SetWriteDeadline(time.Now().Add(writer.writeDeadline))
		defer func() { _ = controller.SetWriteDeadline(time.Time{}) }()
	}
	body = append(body, '\n')
	written, err := writer.writer.Write(body)
	if err != nil {
		return err
	}
	if written != len(body) {
		return io.ErrShortWrite
	}
	writer.connectionByteCount += written
	writer.eventCount++
	return http.NewResponseController(writer.writer).Flush()
}
