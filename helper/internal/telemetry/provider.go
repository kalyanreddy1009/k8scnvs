// SPDX-License-Identifier: AGPL-3.0-only
package telemetry

import (
	"bytes"
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

const (
	queryDeadline          = 5 * time.Second
	maxProviderResponse    = 1 << 20
	maxSeries              = 32
	maxPointsPerSeries     = 120
	maxTotalPoints         = 1000
	maxQueryCharacters     = 512
	maxValueCharacters     = 128
	defaultRangeStepSecond = 15
)

var allowedLabels = map[string]bool{
	"source": true, "destination": true, "namespace": true, "service": true,
	"code": true, "status": true, "method": true, "le": true, "quantile": true,
}

var sensitiveValueTokens = []string{"token", "secret", "password", "credential", "authorization", "kubeconfig"}

type prometheusProvider struct {
	id          string
	destination string
	baseURL     *url.URL
	client      *http.Client
}

func NewPrometheusProvider(id, destination string) (Provider, error) {
	if id != ProviderPrometheus && id != ProviderOpenTelemetry {
		return nil, errors.New("telemetry provider id is invalid")
	}
	parsed, err := url.Parse(destination)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.User != nil || parsed.Host == "" || parsed.Path != "" || parsed.RawQuery != "" || parsed.ForceQuery || parsed.Fragment != "" || destination != parsed.Scheme+"://"+parsed.Host {
		return nil, errors.New("telemetry destination must be an exact HTTP(S) origin")
	}
	ip := net.ParseIP(parsed.Hostname())
	port, portErr := strconv.Atoi(parsed.Port())
	if ip == nil || !ip.IsLoopback() || portErr != nil || port < 1 || port > 65535 {
		return nil, errors.New("telemetry destination must use a literal loopback address and explicit valid port")
	}
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.Proxy = nil
	transport.TLSClientConfig = &tls.Config{MinVersion: tls.VersionTLS12}
	return &prometheusProvider{
		id: id, destination: destination, baseURL: parsed,
		client: &http.Client{Transport: transport, Timeout: queryDeadline, CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
			return http.ErrUseLastResponse
		}},
	}, nil
}

func (provider *prometheusProvider) ID() string          { return provider.id }
func (provider *prometheusProvider) Destination() string { return provider.destination }

func NormalizeQueryRequest(request QueryRequest) (QueryRequest, error) {
	if strings.TrimSpace(request.Query) == "" || utf8.RuneCountInString(request.Query) > maxQueryCharacters || containsControl(request.Query) {
		return QueryRequest{}, telemetryError("INVALID_REQUEST", "telemetry query must be nonblank, at most 512 characters, and contain no controls", false)
	}
	instant := request.RangeSeconds == 0 && request.StepSeconds == 0
	if !instant {
		if request.RangeSeconds < 30 || request.RangeSeconds > 3600 || request.StepSeconds < 0 || request.StepSeconds > 300 || (request.StepSeconds != 0 && request.StepSeconds < 5) {
			return QueryRequest{}, telemetryError("INVALID_REQUEST", "telemetry range or step is invalid", false)
		}
		if request.StepSeconds == 0 {
			request.StepSeconds = defaultRangeStepSecond
		}
		if request.RangeSeconds/request.StepSeconds+1 > maxPointsPerSeries {
			return QueryRequest{}, telemetryError("TELEMETRY_LIMIT", "requested range and step exceed the 120 point series limit", false)
		}
	}
	return request, nil
}

func (provider *prometheusProvider) Query(ctx context.Context, request QueryRequest) (*Result, error) {
	request, err := NormalizeQueryRequest(request)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(ctx, queryDeadline)
	defer cancel()
	now := time.Now().UTC().Truncate(time.Millisecond)
	path := "/api/v1/query"
	parameters := url.Values{"query": []string{request.Query}}
	start, end := now, now
	if request.RangeSeconds != 0 {
		path = "/api/v1/query_range"
		end = now
		start = end.Add(-time.Duration(request.RangeSeconds) * time.Second)
		parameters.Set("start", prometheusTimestamp(start))
		parameters.Set("end", prometheusTimestamp(end))
		parameters.Set("step", strconv.Itoa(request.StepSeconds)+"s")
	}
	queryURL := *provider.baseURL
	queryURL.Path = path
	queryURL.RawQuery = parameters.Encode()
	httpRequest, err := http.NewRequestWithContext(ctx, http.MethodGet, queryURL.String(), nil)
	if err != nil {
		return nil, unavailable()
	}
	response, err := provider.client.Do(httpRequest)
	if err != nil {
		return nil, unavailable()
	}
	defer response.Body.Close()
	if response.StatusCode == http.StatusUnauthorized || response.StatusCode == http.StatusForbidden {
		return nil, telemetryError("TELEMETRY_UNAUTHORIZED", "telemetry provider rejected the query as unauthorized", false)
	}
	if response.StatusCode == http.StatusRequestEntityTooLarge || response.StatusCode == http.StatusTooManyRequests {
		return nil, telemetryError("TELEMETRY_LIMIT", "telemetry provider rejected the query limit", false)
	}
	if response.StatusCode != http.StatusOK {
		return nil, unavailable()
	}
	if response.ContentLength > maxProviderResponse {
		return nil, responseLimit()
	}
	body, err := io.ReadAll(io.LimitReader(response.Body, maxProviderResponse+1))
	if err != nil {
		return nil, unavailable()
	}
	if len(body) > maxProviderResponse {
		return nil, responseLimit()
	}
	result, err := parsePrometheusResult(body)
	if err != nil {
		return nil, err
	}
	result.Provenance = Provenance{
		QueriedAt: now.Format(time.RFC3339Nano), Start: start.Format(time.RFC3339Nano), End: end.Format(time.RFC3339Nano), StepSeconds: request.StepSeconds,
	}
	return result, nil
}

type prometheusEnvelope struct {
	Status string         `json:"status"`
	Data   prometheusData `json:"data"`
}

type prometheusData struct {
	ResultType string             `json:"resultType"`
	Result     []prometheusSample `json:"result"`
}

type prometheusSample struct {
	Metric map[string]string `json:"metric"`
	Value  json.RawMessage   `json:"value"`
	Values json.RawMessage   `json:"values"`
}

func parsePrometheusResult(body []byte) (*Result, error) {
	var envelope prometheusEnvelope
	if err := decodeStrict(body, &envelope); err != nil || envelope.Status != "success" || (envelope.Data.ResultType != "vector" && envelope.Data.ResultType != "matrix") || envelope.Data.Result == nil {
		return nil, unavailable()
	}
	if len(envelope.Data.Result) > maxSeries {
		return nil, responseLimit()
	}
	result := &Result{Status: "complete", ResultType: envelope.Data.ResultType, Series: make([]Series, 0, len(envelope.Data.Result)), Warnings: []Warning{}}
	totalPoints := 0
	labelsOmitted := false
	for _, sample := range envelope.Data.Result {
		if sample.Metric == nil {
			return nil, unavailable()
		}
		series := Series{Labels: map[string]string{}}
		for name, value := range sample.Metric {
			if utf8.RuneCountInString(value) > maxValueCharacters {
				return nil, responseLimit()
			}
			if containsControl(value) || sensitiveValue(value) {
				return nil, unavailable()
			}
			if name == "__name__" {
				series.Metric = value
				continue
			}
			if !allowedLabels[name] {
				labelsOmitted = true
				continue
			}
			series.Labels[name] = value
		}
		var encodedPoints []json.RawMessage
		if envelope.Data.ResultType == "vector" {
			if len(sample.Value) == 0 || len(sample.Values) != 0 {
				return nil, unavailable()
			}
			encodedPoints = []json.RawMessage{sample.Value}
		} else {
			if len(sample.Value) != 0 || len(sample.Values) == 0 || decodeStrict(sample.Values, &encodedPoints) != nil || encodedPoints == nil {
				return nil, unavailable()
			}
			if len(encodedPoints) > maxPointsPerSeries {
				return nil, responseLimit()
			}
		}
		if totalPoints+len(encodedPoints) > maxTotalPoints {
			return nil, responseLimit()
		}
		totalPoints += len(encodedPoints)
		series.Values = make([]Point, 0, len(encodedPoints))
		for _, encodedPoint := range encodedPoints {
			point, pointErr := parsePrometheusPoint(encodedPoint)
			if pointErr != nil {
				return nil, pointErr
			}
			series.Values = append(series.Values, point)
		}
		result.Series = append(result.Series, series)
	}
	if labelsOmitted {
		result.Status = "partial"
		result.Warnings = append(result.Warnings, Warning{Code: "LABELS_OMITTED", Message: "provider labels outside the response allowlist were omitted"})
	}
	return result, nil
}

func parsePrometheusPoint(encoded json.RawMessage) (Point, error) {
	var tuple []json.RawMessage
	if decodeStrict(encoded, &tuple) != nil || len(tuple) != 2 {
		return Point{}, unavailable()
	}
	var timestamp json.Number
	if err := json.Unmarshal(tuple[0], &timestamp); err != nil {
		return Point{}, unavailable()
	}
	if utf8.RuneCountInString(timestamp.String()) > maxValueCharacters {
		return Point{}, responseLimit()
	}
	parsedTimestamp, err := strconv.ParseFloat(timestamp.String(), 64)
	if err != nil || math.IsNaN(parsedTimestamp) || math.IsInf(parsedTimestamp, 0) {
		return Point{}, unavailable()
	}
	var value string
	if err := json.Unmarshal(tuple[1], &value); err != nil || containsControl(value) {
		return Point{}, unavailable()
	}
	if utf8.RuneCountInString(value) > maxValueCharacters {
		return Point{}, responseLimit()
	}
	if _, err := strconv.ParseFloat(value, 64); err != nil {
		return Point{}, unavailable()
	}
	return Point{Timestamp: timestamp.String(), Value: value}, nil
}

func decodeStrict(body []byte, destination any) error {
	decoder := json.NewDecoder(bytes.NewReader(body))
	decoder.DisallowUnknownFields()
	decoder.UseNumber()
	if err := decoder.Decode(destination); err != nil {
		return err
	}
	var trailing any
	if err := decoder.Decode(&trailing); !errors.Is(err, io.EOF) {
		return fmt.Errorf("trailing JSON value")
	}
	return nil
}

func containsControl(value string) bool {
	return strings.IndexFunc(value, unicode.IsControl) >= 0
}

func sensitiveValue(value string) bool {
	lower := strings.ToLower(value)
	for _, token := range sensitiveValueTokens {
		if strings.Contains(lower, token) {
			return true
		}
	}
	return false
}

func prometheusTimestamp(value time.Time) string {
	return strconv.FormatInt(value.Unix(), 10) + fmt.Sprintf(".%03d", value.Nanosecond()/int(time.Millisecond))
}

func unavailable() *Error {
	return telemetryError("TELEMETRY_UNAVAILABLE", "telemetry provider is unavailable or returned an invalid response", true)
}

func responseLimit() *Error {
	return telemetryError("TELEMETRY_LIMIT", "telemetry provider response exceeds a safe response limit", false)
}

func telemetryError(code, message string, retryable bool) *Error {
	return &Error{Code: code, Message: message, Retryable: retryable}
}
