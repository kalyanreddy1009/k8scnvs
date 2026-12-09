// SPDX-License-Identifier: AGPL-3.0-only
package telemetry

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestDestinationValidation(t *testing.T) {
	valid := []string{"http://127.0.0.1:9090", "https://127.0.0.1:9443", "http://[::1]:9090"}
	for _, destination := range valid {
		provider, err := NewPrometheusProvider(ProviderPrometheus, destination)
		if err != nil || provider.Destination() != destination {
			t.Fatalf("valid destination %q rejected: %v", destination, err)
		}
	}
	invalid := []string{
		"", "http://localhost:9090", "http://example.com:9090", "http://127.0.0.1",
		"http://127.0.0.1:0", "http://127.0.0.1:65536", "ftp://127.0.0.1:21",
		"http://user:password@127.0.0.1:9090", "http://127.0.0.1:9090/",
		"http://127.0.0.1:9090/api", "http://127.0.0.1:9090?query=yes",
		"http://127.0.0.1:9090#fragment", "http://10.0.0.2:9090", "http://[::2]:9090",
	}
	for _, destination := range invalid {
		if _, err := NewPrometheusProvider(ProviderPrometheus, destination); err == nil {
			t.Errorf("hostile destination %q accepted", destination)
		}
		if _, err := NewPrometheusProvider(ProviderOpenTelemetry, destination); err == nil {
			t.Errorf("hostile OpenTelemetry destination %q accepted", destination)
		}
	}
	if _, err := NewPrometheusProvider("other", "http://127.0.0.1:9090"); err == nil {
		t.Fatal("unknown provider id accepted")
	}
}

func TestQueryValidationAndRangePointPreflight(t *testing.T) {
	var requests atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		requests.Add(1)
		writer.Header().Set("Content-Type", "application/json")
		_, _ = writer.Write([]byte(`{"status":"success","data":{"resultType":"vector","result":[]}}`))
	}))
	defer upstream.Close()
	provider := newFixtureProvider(t, ProviderPrometheus, upstream)

	valid := []QueryRequest{{Query: "up"}, {Query: "rate(requests_total[5m])", RangeSeconds: 60, StepSeconds: 15}, {Query: "up", RangeSeconds: 30}}
	for index, query := range valid {
		if _, err := provider.Query(context.Background(), query); err != nil {
			t.Errorf("valid query at index %d was rejected", index)
		}
	}
	invalid := []QueryRequest{
		{}, {Query: " \t\n"}, {Query: strings.Repeat("q", 513)}, {Query: "up\x00"},
		{Query: "up", StepSeconds: 15}, {Query: "up", RangeSeconds: 29},
		{Query: "up", RangeSeconds: 3601}, {Query: "up", RangeSeconds: -1},
		{Query: "up", RangeSeconds: 60, StepSeconds: 4}, {Query: "up", RangeSeconds: 60, StepSeconds: 301},
		{Query: "up", RangeSeconds: 3600, StepSeconds: 15},
	}
	before := requests.Load()
	for index, query := range invalid {
		if _, err := provider.Query(context.Background(), query); err == nil {
			t.Errorf("invalid query at index %d was accepted", index)
		}
	}
	if got := requests.Load() - before; got != 0 {
		t.Fatalf("invalid queries reached upstream %d times", got)
	}
}

func TestPrometheusQueryParametersAndResponsePreservation(t *testing.T) {
	type observed struct {
		path   string
		values url.Values
	}
	observedRequests := make(chan observed, 2)
	upstream := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		observedRequests <- observed{path: request.URL.Path, values: request.URL.Query()}
		writer.Header().Set("Content-Type", "application/json")
		if request.URL.Path == "/api/v1/query" {
			_, _ = writer.Write([]byte(`{"status":"success","data":{"resultType":"vector","result":[{"metric":{"__name__":"requests_total","source":"helper","destination":"primary","job":"omitted"},"value":[1700000000.125,"1.2500"]}]}}`))
			return
		}
		_, _ = writer.Write([]byte(`{"status":"success","data":{"resultType":"matrix","result":[{"metric":{"__name__":"requests_total","source":"helper","destination":"primary"},"values":[[1700000000.125,"1.2500"],[1700000015,"NaN"]]}]}}`))
	}))
	defer upstream.Close()
	provider := newFixtureProvider(t, ProviderPrometheus, upstream)

	instant, err := provider.Query(context.Background(), QueryRequest{Query: `requests_total{source="helper"}`})
	if err != nil {
		t.Fatal(err)
	}
	request := <-observedRequests
	if request.path != "/api/v1/query" || request.values.Get("query") != `requests_total{source="helper"}` || len(request.values) != 1 {
		t.Fatalf("unexpected instant query path or parameter schema: %s", request.path)
	}
	if instant.ResultType != "vector" || instant.Status != "partial" || len(instant.Series) != 1 || len(instant.Warnings) != 1 || instant.Warnings[0].Code != "LABELS_OMITTED" {
		t.Fatalf("unexpected instant result: %+v", instant)
	}
	series := instant.Series[0]
	if series.Metric != "requests_total" || series.Labels["source"] != "helper" || series.Labels["destination"] != "primary" || len(series.Labels) != 2 || series.Values[0].Timestamp != "1700000000.125" || series.Values[0].Value != "1.2500" {
		t.Fatalf("actual response strings were not preserved: %+v", series)
	}

	ranged, err := provider.Query(context.Background(), QueryRequest{Query: "requests_total", RangeSeconds: 30})
	if err != nil {
		t.Fatal(err)
	}
	request = <-observedRequests
	if request.path != "/api/v1/query_range" || request.values.Get("query") != "requests_total" || request.values.Get("step") != "15s" || len(request.values) != 4 {
		t.Fatalf("unexpected range query path or parameter schema: %s", request.path)
	}
	start, startErr := strconv.ParseFloat(request.values.Get("start"), 64)
	end, endErr := strconv.ParseFloat(request.values.Get("end"), 64)
	if startErr != nil || endErr != nil || end-start != 30 {
		t.Fatalf("invalid requested recording window: start=%f end=%f", start, end)
	}
	if ranged.ResultType != "matrix" || ranged.Status != "complete" || len(ranged.Series) != 1 || len(ranged.Series[0].Values) != 2 || ranged.Series[0].Values[1].Value != "NaN" || ranged.Provenance.StepSeconds != 15 {
		t.Fatalf("unexpected range result: %+v", ranged)
	}
	if ranged.Provenance.QueriedAt == "" || ranged.Provenance.Start == "" || ranged.Provenance.End == "" {
		t.Fatalf("missing provenance: %+v", ranged.Provenance)
	}
}

func TestStrictPrometheusDTOAndEmptyResult(t *testing.T) {
	tests := []struct {
		name string
		body string
	}{
		{name: "provider error", body: `{"status":"error","errorType":"bad_data","error":"raw query secret"}`},
		{name: "unknown field", body: `{"status":"success","data":{"resultType":"vector","result":[],"unexpected":true}}`},
		{name: "wrong result type", body: `{"status":"success","data":{"resultType":"scalar","result":[]}}`},
		{name: "non finite timestamp", body: `{"status":"success","data":{"resultType":"vector","result":[{"metric":{},"value":["NaN","1"]}]}}`},
		{name: "numeric sample value", body: `{"status":"success","data":{"resultType":"vector","result":[{"metric":{},"value":[1700000000,1]}]}}`},
		{name: "missing value", body: `{"status":"success","data":{"resultType":"vector","result":[{"metric":{}}]}}`},
		{name: "malformed point", body: `{"status":"success","data":{"resultType":"vector","result":[{"metric":{},"value":[1700000000]}]}}`},
		{name: "non string label", body: `{"status":"success","data":{"resultType":"vector","result":[{"metric":{"source":1},"value":[1700000000,"1"]}]}}`},
		{name: "trailing json", body: `{"status":"success","data":{"resultType":"vector","result":[]}} {}`},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			upstream := fixtureServer(t, http.StatusOK, test.body)
			provider := newFixtureProvider(t, ProviderPrometheus, upstream)
			result, err := provider.Query(context.Background(), QueryRequest{Query: "sensitive-query"})
			assertTelemetryError(t, err, "TELEMETRY_UNAVAILABLE")
			if result != nil || strings.Contains(err.Error(), "sensitive-query") || strings.Contains(err.Error(), "raw query secret") {
				t.Fatal("unsafe provider error or leaked provider data")
			}
		})
	}

	upstream := fixtureServer(t, http.StatusOK, `{"status":"success","data":{"resultType":"vector","result":[]}}`)
	defer upstream.Close()
	provider := newFixtureProvider(t, ProviderPrometheus, upstream)
	result, err := provider.Query(context.Background(), QueryRequest{Query: "absent_metric"})
	if err != nil || result.Status != "complete" || result.Series == nil || len(result.Series) != 0 || result.Warnings == nil {
		t.Fatalf("empty result must be complete and empty: result=%+v err=%v", result, err)
	}
}

func TestSeriesPointAndLabelLimitsRejectWithoutTruncation(t *testing.T) {
	tests := []struct {
		name string
		body string
		code string
	}{
		{name: "series", body: vectorFixture(33, 1, "source", "safe"), code: "TELEMETRY_LIMIT"},
		{name: "points per series", body: matrixFixture(1, 121), code: "TELEMETRY_LIMIT"},
		{name: "total points", body: matrixFixture(9, 120), code: "TELEMETRY_LIMIT"},
		{name: "long label", body: vectorFixture(1, 1, "source", strings.Repeat("x", 129)), code: "TELEMETRY_LIMIT"},
		{name: "control label", body: vectorFixture(1, 1, "source", "bad\nvalue"), code: "TELEMETRY_UNAVAILABLE"},
		{name: "sensitive token", body: vectorFixture(1, 1, "source", "my-TOKEN-value"), code: "TELEMETRY_UNAVAILABLE"},
		{name: "sensitive password", body: vectorFixture(1, 1, "destination", "Password=value"), code: "TELEMETRY_UNAVAILABLE"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			upstream := fixtureServer(t, http.StatusOK, test.body)
			provider := newFixtureProvider(t, ProviderPrometheus, upstream)
			result, err := provider.Query(context.Background(), QueryRequest{Query: "fixture"})
			if err == nil || result != nil {
				t.Fatalf("overflow or hostile response was returned: %+v", result)
			}
			if code := telemetryErrorCode(err); code != test.code {
				t.Fatalf("unsafe error code %q, expected %q", code, test.code)
			}
			for _, forbidden := range []string{"my-TOKEN-value", "Password=value", "bad\nvalue", strings.Repeat("x", 129)} {
				if forbidden != "" && strings.Contains(err.Error(), forbidden) {
					t.Fatal("provider data leaked in error")
				}
			}
		})
	}
}

func TestTransportErrorsRedirectsTLSAndBodyCap(t *testing.T) {
	t.Run("unavailable", func(t *testing.T) {
		listener, err := net.Listen("tcp4", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		destination := "http://" + listener.Addr().String()
		_ = listener.Close()
		provider, err := NewPrometheusProvider(ProviderPrometheus, destination)
		if err != nil {
			t.Fatal(err)
		}
		_, queryErr := provider.Query(context.Background(), QueryRequest{Query: "up"})
		assertTelemetryError(t, queryErr, "TELEMETRY_UNAVAILABLE")
	})
	for _, status := range []int{http.StatusUnauthorized, http.StatusForbidden} {
		t.Run(fmt.Sprintf("status %d", status), func(t *testing.T) {
			upstream := fixtureServer(t, status, `secret upstream body`)
			provider := newFixtureProvider(t, ProviderPrometheus, upstream)
			result, err := provider.Query(context.Background(), QueryRequest{Query: "up"})
			assertTelemetryError(t, err, "TELEMETRY_UNAUTHORIZED")
			if result != nil || strings.Contains(err.Error(), "secret upstream body") {
				t.Fatal("upstream body leaked")
			}
		})
	}
	t.Run("redirect not followed", func(t *testing.T) {
		var redirected atomic.Bool
		target := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { redirected.Store(true) }))
		defer target.Close()
		upstream := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
			http.Redirect(writer, request, target.URL, http.StatusFound)
		}))
		defer upstream.Close()
		provider := newFixtureProvider(t, ProviderPrometheus, upstream)
		_, err := provider.Query(context.Background(), QueryRequest{Query: "up"})
		assertTelemetryError(t, err, "TELEMETRY_UNAVAILABLE")
		if redirected.Load() {
			t.Fatal("provider followed a redirect")
		}
	})
	t.Run("TLS verification mandatory", func(t *testing.T) {
		upstream := httptest.NewTLSServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
			_, _ = writer.Write([]byte(`{"status":"success","data":{"resultType":"vector","result":[]}}`))
		}))
		defer upstream.Close()
		provider, err := NewPrometheusProvider(ProviderPrometheus, upstream.URL)
		if err != nil {
			t.Fatal(err)
		}
		_, err = provider.Query(context.Background(), QueryRequest{Query: "up"})
		assertTelemetryError(t, err, "TELEMETRY_UNAVAILABLE")
	})
	t.Run("body cap", func(t *testing.T) {
		upstream := fixtureServer(t, http.StatusOK, `{"data":"`+strings.Repeat("x", 1<<20)+`"}`)
		provider := newFixtureProvider(t, ProviderPrometheus, upstream)
		_, err := provider.Query(context.Background(), QueryRequest{Query: "up"})
		assertTelemetryError(t, err, "TELEMETRY_LIMIT")
	})
}

func TestQueryDeadlineAndDisconnectCancellation(t *testing.T) {
	started := make(chan struct{})
	upstream := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		close(started)
		<-request.Context().Done()
	}))
	defer upstream.Close()
	provider := newFixtureProvider(t, ProviderPrometheus, upstream)
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() {
		_, err := provider.Query(ctx, QueryRequest{Query: "up"})
		done <- err
	}()
	select {
	case <-started:
	case <-time.After(2 * time.Second):
		t.Fatal("query did not start")
	}
	cancel()
	select {
	case err := <-done:
		assertTelemetryError(t, err, "TELEMETRY_UNAVAILABLE")
	case <-time.After(2 * time.Second):
		t.Fatal("cancellation did not reach the provider")
	}
}

func TestQueryHasFiveSecondDeadline(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		<-request.Context().Done()
	}))
	defer upstream.Close()
	provider := newFixtureProvider(t, ProviderPrometheus, upstream)
	started := time.Now()
	_, err := provider.Query(context.Background(), QueryRequest{Query: "up"})
	elapsed := time.Since(started)
	assertTelemetryError(t, err, "TELEMETRY_UNAVAILABLE")
	if elapsed < 4*time.Second || elapsed > 8*time.Second {
		t.Fatalf("query deadline was not approximately five seconds: %s", elapsed)
	}
}

func newFixtureProvider(t *testing.T, id string, upstream *httptest.Server) Provider {
	t.Helper()
	provider, err := NewPrometheusProvider(id, upstream.URL)
	if err != nil {
		t.Fatal(err)
	}
	return provider
}

func fixtureServer(t *testing.T, status int, body string) *httptest.Server {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		writer.WriteHeader(status)
		_, _ = writer.Write([]byte(body))
	}))
	t.Cleanup(server.Close)
	return server
}

func assertTelemetryError(t *testing.T, err error, code string) {
	t.Helper()
	if err == nil || telemetryErrorCode(err) != code {
		t.Fatalf("expected %s, got %s", code, telemetryErrorCode(err))
	}
}

func vectorFixture(series, points int, label, value string) string {
	items := make([]string, 0, series)
	for index := 0; index < series; index++ {
		metric := fmt.Sprintf(`{"__name__":"fixture","%s":%q,"series":"%d"}`, label, value, index)
		items = append(items, fmt.Sprintf(`{"metric":%s,"value":[1700000000,"1"]}`, metric))
	}
	return fmt.Sprintf(`{"status":"success","data":{"resultType":"vector","result":[%s]}}`, strings.Join(items, ","))
}

func matrixFixture(series, points int) string {
	items := make([]string, 0, series)
	for index := 0; index < series; index++ {
		values := make([]string, 0, points)
		for point := 0; point < points; point++ {
			values = append(values, fmt.Sprintf(`[%d,"1"]`, 1700000000+point))
		}
		items = append(items, fmt.Sprintf(`{"metric":{"__name__":"fixture","source":"%d"},"values":[%s]}`, index, strings.Join(values, ",")))
	}
	return fmt.Sprintf(`{"status":"success","data":{"resultType":"matrix","result":[%s]}}`, strings.Join(items, ","))
}

func telemetryErrorCode(err error) string {
	var telemetryErr *Error
	if errors.As(err, &telemetryErr) {
		return telemetryErr.Code
	}
	return ""
}

func TestErrorJSONShape(t *testing.T) {
	body, err := json.Marshal(&Error{Code: "TELEMETRY_LIMIT", Message: "safe", Retryable: true})
	if err != nil || string(body) != `{"code":"TELEMETRY_LIMIT","message":"safe","retryable":true}` {
		t.Fatalf("unexpected telemetry error JSON: %s %v", body, err)
	}
}
