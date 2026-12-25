// SPDX-License-Identifier: AGPL-3.0-only
package telemetry_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promhttp"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/exporters/otlp/otlpmetric/otlpmetrichttp"
	otelmetric "go.opentelemetry.io/otel/metric"
	sdkmetric "go.opentelemetry.io/otel/sdk/metric"
	"k8scnvs.local/helper/internal/clusterapp"
	"k8scnvs.local/helper/internal/telemetry"
)

const (
	integrationToken  = "integration-session-token-that-is-long-enough"
	integrationOrigin = "https://app.example"
)

func TestRealPrometheusAndOTLPCollectorIntegration(t *testing.T) {
	tools := testToolDirectory(t)
	prometheusBinary := testTool(t, tools, "prometheus", "3.16.0")
	collectorBinary := testTool(t, tools, "otelcol", "0.166.0")
	promPort := freeLoopbackPort(t)
	collectorPort := freeLoopbackPort(t)
	otlpPort := freeLoopbackPort(t)
	temporary := t.TempDir()

	collectorConfig := fmt.Sprintf(`receivers:
  otlp:
    protocols:
      http:
        endpoint: 127.0.0.1:%d
exporters:
  prometheus:
    endpoint: 127.0.0.1:%d
    send_timestamps: true
service:
  telemetry:
    logs:
      level: error
    metrics:
      level: none
  pipelines:
    metrics:
      receivers: [otlp]
      exporters: [prometheus]
`, otlpPort, collectorPort)
	collectorConfigPath := filepath.Join(temporary, "collector.yaml")
	if err := os.WriteFile(collectorConfigPath, []byte(collectorConfig), 0o600); err != nil {
		t.Fatal(err)
	}
	collector := startTestProcess(t, collectorBinary, "--config="+collectorConfigPath)
	defer collector.stop(t)
	waitHTTPReady(t, fmt.Sprintf("http://127.0.0.1:%d/metrics", collectorPort), collector)

	registry := prometheus.NewRegistry()
	directCounter := prometheus.NewCounterVec(prometheus.CounterOpts{Name: "demo_direct_requests_total", Help: "Actual direct test observations."}, []string{"source", "destination"})
	directHistogram := prometheus.NewHistogramVec(prometheus.HistogramOpts{Name: "demo_direct_request_duration_seconds", Help: "Actual direct test durations.", Buckets: []float64{0.01, 0.1, 1}}, []string{"source", "destination"})
	registry.MustRegister(directCounter, directHistogram)
	directCounter.WithLabelValues("promhttp", "direct-emitter").Add(3)
	directHistogram.WithLabelValues("promhttp", "direct-emitter").Observe(0.025)
	emitter := httptest.NewServer(promhttp.HandlerFor(registry, promhttp.HandlerOpts{}))
	defer emitter.Close()
	_, emitterPortText, err := net.SplitHostPort(strings.TrimPrefix(emitter.URL, "http://"))
	if err != nil {
		t.Fatal(err)
	}

	otelExporter, err := otlpmetrichttp.New(context.Background(), otlpmetrichttp.WithEndpoint(fmt.Sprintf("127.0.0.1:%d", otlpPort)), otlpmetrichttp.WithInsecure(), otlpmetrichttp.WithTimeout(2*time.Second))
	if err != nil {
		t.Fatal(err)
	}
	meterProvider := sdkmetric.NewMeterProvider(
		sdkmetric.WithReader(sdkmetric.NewPeriodicReader(otelExporter, sdkmetric.WithInterval(200*time.Millisecond))),
		sdkmetric.WithView(sdkmetric.NewView(sdkmetric.Instrument{Name: "demo_otel_request_duration"}, sdkmetric.Stream{Aggregation: sdkmetric.AggregationExplicitBucketHistogram{Boundaries: []float64{0.01, 0.1, 1}}})),
	)
	meter := meterProvider.Meter("k8scnvs/demo-integration")
	counter, err := meter.Int64Counter("demo_otel_requests", otelmetric.WithDescription("Actual OTLP test observations."))
	if err != nil {
		t.Fatal(err)
	}
	histogram, err := meter.Float64Histogram("demo_otel_request_duration", otelmetric.WithDescription("Actual OTLP test durations."), otelmetric.WithUnit("s"))
	if err != nil {
		t.Fatal(err)
	}
	observationContext, stopObserving := context.WithCancel(context.Background())
	var observations sync.WaitGroup
	observations.Add(1)
	go func() {
		defer observations.Done()
		ticker := time.NewTicker(100 * time.Millisecond)
		defer ticker.Stop()
		attributes := otelmetric.WithAttributes(attribute.String("source", "otel-sdk"), attribute.String("destination", "otlp-collector"))
		counter.Add(observationContext, 1, attributes)
		histogram.Record(observationContext, 0.04, attributes)
		for {
			select {
			case <-observationContext.Done():
				return
			case <-ticker.C:
				counter.Add(observationContext, 1, attributes)
				histogram.Record(observationContext, 0.04, attributes)
			}
		}
	}()
	var otelShutdownOnce sync.Once
	shutdownOTel := func() {
		otelShutdownOnce.Do(func() {
			stopObserving()
			observations.Wait()
			shutdownContext, cancel := context.WithTimeout(context.Background(), 3*time.Second)
			defer cancel()
			if err := meterProvider.Shutdown(shutdownContext); err != nil {
				t.Error("OTel SDK shutdown failed")
			}
		})
	}
	defer shutdownOTel()
	flushContext, cancelFlush := context.WithTimeout(context.Background(), 3*time.Second)
	if err := meterProvider.ForceFlush(flushContext); err != nil {
		cancelFlush()
		t.Fatal("initial OTel export failed")
	}
	cancelFlush()

	prometheusConfig := fmt.Sprintf(`global:
  scrape_interval: 200ms
  evaluation_interval: 1s
scrape_configs:
  - job_name: demo-direct
    scrape_interval: 200ms
    static_configs:
      - targets: ['127.0.0.1:%s']
  - job_name: demo-otel-collector
    scrape_interval: 200ms
    static_configs:
      - targets: ['127.0.0.1:%d']
`, emitterPortText, collectorPort)
	prometheusConfigPath := filepath.Join(temporary, "prometheus.yaml")
	if err := os.WriteFile(prometheusConfigPath, []byte(prometheusConfig), 0o600); err != nil {
		t.Fatal(err)
	}
	prometheusProcess := startTestProcess(t, prometheusBinary,
		"--config.file="+prometheusConfigPath,
		"--storage.tsdb.path="+filepath.Join(temporary, "prometheus-data"),
		fmt.Sprintf("--web.listen-address=127.0.0.1:%d", promPort),
		"--log.level=error",
	)
	defer prometheusProcess.stop(t)
	prometheusDestination := fmt.Sprintf("http://127.0.0.1:%d", promPort)
	waitHTTPReady(t, prometheusDestination+"/-/ready", prometheusProcess)

	helper, helperURL := newPublicTelemetryHelper(t, prometheusDestination)
	defer helper.Close()
	client := helper.Client()
	providers := queryProviderList(t, client, helperURL)
	if len(providers) != 2 || providers[0].Destination != prometheusDestination || providers[1].Destination != prometheusDestination {
		t.Fatalf("real provider destinations not preserved: %+v", providers)
	}

	for _, expected := range []struct {
		provider    string
		metric      string
		query       string
		source      string
		destination string
	}{
		{provider: telemetry.ProviderPrometheus, metric: "demo_direct_requests_total", query: `demo_direct_requests_total{source="promhttp",destination="direct-emitter"}`, source: "promhttp", destination: "direct-emitter"},
		{provider: telemetry.ProviderPrometheus, metric: "demo_direct_request_duration_seconds_bucket", query: `demo_direct_request_duration_seconds_bucket{source="promhttp",destination="direct-emitter",le="0.1"}`, source: "promhttp", destination: "direct-emitter"},
		{provider: telemetry.ProviderOpenTelemetry, metric: "demo_otel_requests_total", query: `demo_otel_requests_total{source="otel-sdk",destination="otlp-collector"}`, source: "otel-sdk", destination: "otlp-collector"},
		{provider: telemetry.ProviderOpenTelemetry, metric: "demo_otel_request_duration_seconds_bucket", query: `demo_otel_request_duration_seconds_bucket{source="otel-sdk",destination="otlp-collector",le="0.1"}`, source: "otel-sdk", destination: "otlp-collector"},
	} {
		waitRealSeries(t, client, helperURL, expected.provider, expected.query, expected.metric, expected.source, expected.destination, false)
	}
	for _, expected := range []struct {
		provider    string
		metric      string
		query       string
		source      string
		destination string
	}{
		{provider: telemetry.ProviderPrometheus, metric: "demo_direct_requests_total", query: `demo_direct_requests_total{source="promhttp",destination="direct-emitter"}`, source: "promhttp", destination: "direct-emitter"},
		{provider: telemetry.ProviderOpenTelemetry, metric: "demo_otel_requests_total", query: `demo_otel_requests_total{source="otel-sdk",destination="otlp-collector"}`, source: "otel-sdk", destination: "otlp-collector"},
	} {
		waitRealSeries(t, client, helperURL, expected.provider, expected.query, expected.metric, expected.source, expected.destination, true)
	}

	shutdownOTel()
	prometheusProcess.stop(t)
	collector.stop(t)
	assertLoopbackClosed(t, promPort)
	assertLoopbackClosed(t, collectorPort)
	assertLoopbackClosed(t, otlpPort)
}

func waitRealSeries(t *testing.T, client *http.Client, helperURL, provider, query, metricName, source, destination string, ranged bool) {
	t.Helper()
	deadline := time.Now().Add(30 * time.Second)
	var lastStatus int
	for {
		jobID := fmt.Sprintf("real-%s-%d", provider, time.Now().UnixNano())
		rangeSeconds, stepSeconds := 0, 0
		if ranged {
			rangeSeconds, stepSeconds = 30, 5
		}
		response, result := queryPublicTelemetry(t, client, helperURL, provider, query, jobID, rangeSeconds, stepSeconds)
		lastStatus = response.StatusCode
		if response.StatusCode == http.StatusOK && result.Provider == provider && result.ResultType == expectedResultType(ranged) && len(result.Series) > 0 && result.Provenance.StepSeconds == stepSeconds {
			matching := make([]telemetry.Series, 0)
			for _, series := range result.Series {
				if series.Metric == metricName && series.Labels["source"] == source && series.Labels["destination"] == destination && len(series.Values) > 0 {
					matching = append(matching, series)
				}
			}
			if len(matching) > 0 {
				valid := true
				totalPoints := 0
				var latestValue float64
				for _, series := range matching {
					totalPoints += len(series.Values)
					if ranged && len(series.Values) < 2 {
						valid = false
					}
					previousTimestamp := float64(-1)
					for _, point := range series.Values {
						timestamp, timestampErr := strconv.ParseFloat(point.Timestamp, 64)
						value, valueErr := strconv.ParseFloat(point.Value, 64)
						if timestampErr != nil || valueErr != nil || timestamp <= previousTimestamp || value <= 0 {
							valid = false
						}
						previousTimestamp = timestamp
						latestValue = value
					}
				}
				if valid && (!ranged || totalPoints >= 2) {
					if result.Status != "partial" || len(result.Warnings) != 1 || result.Warnings[0].Code != "LABELS_OMITTED" {
						t.Fatalf("real scrape labels were not accounted for: %+v", result.Warnings)
					}
					start, startErr := time.Parse(time.RFC3339Nano, result.Provenance.Start)
					end, endErr := time.Parse(time.RFC3339Nano, result.Provenance.End)
					_, queriedErr := time.Parse(time.RFC3339Nano, result.Provenance.QueriedAt)
					if startErr != nil || endErr != nil || queriedErr != nil {
						t.Fatalf("real provenance timestamps invalid: %+v", result.Provenance)
					}
					if ranged && end.Sub(start) != 30*time.Second {
						t.Fatalf("real recording window invalid: %+v", result.Provenance)
					}
					t.Logf("REAL SERIES provider=%s metric=%s series=%d points=%d latestValue=%s source=%s destination=%s ranged=%t", provider, metricName, len(matching), totalPoints, strconv.FormatFloat(latestValue, 'g', -1, 64), source, destination, ranged)
					return
				}
			}
		}
		if time.Now().After(deadline) {
			t.Fatalf("real emitted series did not arrive: provider=%s metric=%s lastHTTPStatus=%d", provider, metricName, lastStatus)
		}
		time.Sleep(500 * time.Millisecond)
	}
}

func expectedResultType(ranged bool) string {
	if ranged {
		return "matrix"
	}
	return "vector"
}

func queryPublicTelemetry(t *testing.T, client *http.Client, helperURL, provider, query, jobID string, rangeSeconds, stepSeconds int) (*http.Response, telemetry.QueryResponse) {
	t.Helper()
	body, err := json.Marshal(map[string]any{"version": 1, "jobId": jobID, "operation": "telemetry.query", "provider": provider, "query": query, "rangeSeconds": rangeSeconds, "stepSeconds": stepSeconds})
	if err != nil {
		t.Fatal(err)
	}
	request, err := http.NewRequest(http.MethodPost, helperURL+"/v1/telemetry/query", bytes.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	request.Header.Set("Origin", integrationOrigin)
	request.Header.Set("X-K8scnvs-Session", integrationToken)
	request.Header.Set("Content-Type", "application/json")
	response, err := client.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	responseBody, err := io.ReadAll(io.LimitReader(response.Body, 1<<20))
	if err != nil {
		t.Fatal(err)
	}
	var result telemetry.QueryResponse
	if response.StatusCode == http.StatusOK {
		if err := json.Unmarshal(responseBody, &result); err != nil {
			t.Fatalf("invalid real query response DTO: %v", err)
		}
	}
	return response, result
}

func queryProviderList(t *testing.T, client *http.Client, helperURL string) []telemetry.ProviderInfo {
	t.Helper()
	request, err := http.NewRequest(http.MethodPost, helperURL+"/v1/telemetry/providers", strings.NewReader(`{"version":1,"operation":"telemetry.providers"}`))
	if err != nil {
		t.Fatal(err)
	}
	request.Header.Set("Origin", integrationOrigin)
	request.Header.Set("X-K8scnvs-Session", integrationToken)
	request.Header.Set("Content-Type", "application/json")
	response, err := client.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	var result struct {
		Providers []telemetry.ProviderInfo `json:"providers"`
	}
	if response.StatusCode != http.StatusOK || json.NewDecoder(response.Body).Decode(&result) != nil {
		t.Fatalf("real provider list failed with HTTP %d", response.StatusCode)
	}
	return result.Providers
}

func newPublicTelemetryHelper(t *testing.T, destination string) (*httptest.Server, string) {
	t.Helper()
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	application, err := clusterapp.NewServer(clusterapp.ServerConfig{Origin: integrationOrigin, SessionToken: integrationToken, Port: listener.Addr().(*net.TCPAddr).Port, TelemetryPrometheusURL: destination, TelemetryOpenTelemetryURL: destination})
	if err != nil {
		_ = listener.Close()
		t.Fatal(err)
	}
	server := &httptest.Server{Listener: listener, Config: &http.Server{Handler: application}}
	server.Start()
	return server, server.URL
}

func testToolDirectory(t *testing.T) string {
	t.Helper()
	if override := os.Getenv("K8SCNVS_TEST_TOOLS"); override != "" {
		absolute, err := filepath.Abs(override)
		if err != nil {
			t.Fatal(err)
		}
		return absolute
	}
	_, filename, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("could not locate integration tools")
	}
	return filepath.Clean(filepath.Join(filepath.Dir(filename), "..", "..", "..", "tools", "test"))
}

func testTool(t *testing.T, directory, name, version string) string {
	t.Helper()
	binaryName := name
	if runtime.GOOS == "windows" {
		binaryName += ".exe"
	}
	candidates := []string{
		filepath.Join(directory, binaryName),
		filepath.Join(directory, name, binaryName),
		filepath.Join(directory, name, fmt.Sprintf("%s-%s.%s-%s", name, version, runtime.GOOS, runtime.GOARCH), binaryName),
	}
	for _, binary := range candidates {
		info, err := os.Stat(binary)
		if err != nil || info.IsDir() {
			continue
		}
		output, err := exec.Command(binary, "--version").CombinedOutput()
		if err != nil {
			t.Fatalf("pinned tool %s is unavailable: %v; safe tool output: %s", name, err, strings.TrimSpace(string(output)))
		}
		if !strings.Contains(string(output), version) {
			t.Fatalf("pinned tool %s version mismatch; safe tool output: %s", name, strings.TrimSpace(string(output)))
		}
		return binary
	}
	t.Fatalf("pinned tool %s was not found in a supported tools/test layout", name)
	return ""
}

func freeLoopbackPort(t *testing.T) int {
	t.Helper()
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := listener.Addr().(*net.TCPAddr).Port
	if err := listener.Close(); err != nil {
		t.Fatal(err)
	}
	return port
}

type lockedProcessOutput struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (output *lockedProcessOutput) Write(content []byte) (int, error) {
	output.mu.Lock()
	defer output.mu.Unlock()
	if output.buf.Len()+len(content) > 64<<10 {
		return len(content), nil
	}
	return output.buf.Write(content)
}

func (output *lockedProcessOutput) String() string {
	output.mu.Lock()
	defer output.mu.Unlock()
	return output.buf.String()
}

type testProcess struct {
	command *exec.Cmd
	output  *lockedProcessOutput
	done    chan struct{}
	waitErr error
	once    sync.Once
}

func startTestProcess(t *testing.T, binary string, arguments ...string) *testProcess {
	t.Helper()
	command := exec.Command(binary, arguments...)
	output := &lockedProcessOutput{}
	command.Stdout = output
	command.Stderr = output
	process := &testProcess{command: command, output: output, done: make(chan struct{})}
	if err := command.Start(); err != nil {
		t.Fatalf("could not start pinned process: %v", err)
	}
	go func() {
		process.waitErr = command.Wait()
		close(process.done)
	}()
	return process
}

func (process *testProcess) stop(t *testing.T) {
	t.Helper()
	process.once.Do(func() {
		if process.command.Process != nil {
			_ = process.command.Process.Kill()
		}
		select {
		case <-process.done:
		case <-time.After(5 * time.Second):
			t.Error("pinned process did not stop")
		}
	})
}

func waitHTTPReady(t *testing.T, endpoint string, process *testProcess) {
	t.Helper()
	client := &http.Client{Transport: &http.Transport{Proxy: nil}, Timeout: 250 * time.Millisecond}
	deadline := time.Now().Add(20 * time.Second)
	for {
		request, err := http.NewRequest(http.MethodGet, endpoint, nil)
		if err != nil {
			t.Fatal(err)
		}
		response, err := client.Do(request)
		if err == nil {
			_, _ = io.Copy(io.Discard, io.LimitReader(response.Body, 1024))
			_ = response.Body.Close()
			if response.StatusCode >= 200 && response.StatusCode < 300 {
				return
			}
		}
		select {
		case <-process.done:
			t.Fatalf("pinned process exited before readiness: %v; safe tool output: %s", process.waitErr, process.output.String())
		default:
		}
		if time.Now().After(deadline) {
			process.stop(t)
			t.Fatalf("pinned process readiness timed out; safe tool output: %s", process.output.String())
		}
		time.Sleep(200 * time.Millisecond)
	}
}

func assertLoopbackClosed(t *testing.T, port int) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for {
		connection, err := net.DialTimeout("tcp4", fmt.Sprintf("127.0.0.1:%d", port), 100*time.Millisecond)
		if err != nil {
			return
		}
		_ = connection.Close()
		if time.Now().After(deadline) {
			t.Errorf("listener on loopback port %d remained open after cleanup", port)
			return
		}
		time.Sleep(100 * time.Millisecond)
	}
}
