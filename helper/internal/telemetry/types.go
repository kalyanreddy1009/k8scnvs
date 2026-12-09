// SPDX-License-Identifier: AGPL-3.0-only
package telemetry

import "context"

const (
	ProviderPrometheus    = "prometheus"
	ProviderOpenTelemetry = "opentelemetry"
)

type ProviderInfo struct {
	ID          string `json:"id"`
	Destination string `json:"destination"`
}

type QueryRequest struct {
	Query        string
	RangeSeconds int
	StepSeconds  int
}

type Point struct {
	Timestamp string `json:"timestamp"`
	Value     string `json:"value"`
}

type Series struct {
	Metric string            `json:"metric"`
	Labels map[string]string `json:"labels"`
	Values []Point           `json:"values"`
}

type Warning struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

type Provenance struct {
	QueriedAt   string `json:"queriedAt"`
	Start       string `json:"start"`
	End         string `json:"end"`
	StepSeconds int    `json:"stepSeconds"`
}

type Result struct {
	Status     string     `json:"status"`
	ResultType string     `json:"resultType"`
	Series     []Series   `json:"series"`
	Warnings   []Warning  `json:"warnings"`
	Provenance Provenance `json:"provenance"`
}

type QueryResponse struct {
	JobID      string     `json:"jobId"`
	Status     string     `json:"status"`
	Provider   string     `json:"provider"`
	ResultType string     `json:"resultType"`
	Series     []Series   `json:"series"`
	Warnings   []Warning  `json:"warnings"`
	Provenance Provenance `json:"provenance"`
}

type Error struct {
	Code      string `json:"code"`
	Message   string `json:"message"`
	Retryable bool   `json:"retryable"`
}

func (err *Error) Error() string {
	return err.Message
}

type Provider interface {
	ID() string
	Destination() string
	Query(context.Context, QueryRequest) (*Result, error)
}
