// SPDX-License-Identifier: AGPL-3.0-only
// Test-only real telemetry emitter for Playwright. It is not part of the application API.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promhttp"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/exporters/otlp/otlpmetric/otlpmetrichttp"
	otelmetric "go.opentelemetry.io/otel/metric"
	sdkmetric "go.opentelemetry.io/otel/sdk/metric"
	"k8scnvs.local/helper/internal/isolate"
)

type ready struct {
	DirectOrigin string `json:"directOrigin"`
}

func main() {
	if err := run(); err != nil {
		log.Printf("telemetry fixture stopped: %v", err)
		os.Exit(1)
	}
}

func run() error {
	directAddress := flag.String("direct-address", "", "loopback host:port for the real promhttp listener")
	otlpEndpoint := flag.String("otlp-endpoint", "", "loopback host:port for the real OTLP/HTTP receiver")
	readyFile := flag.String("ready-file", "", "private JSON file written after initial real emission and export")
	flag.Parse()
	if *directAddress == "" || *otlpEndpoint == "" || *readyFile == "" {
		return errors.New("direct-address, otlp-endpoint, and ready-file are required")
	}

	listener, err := net.Listen("tcp4", *directAddress)
	if err != nil {
		return fmt.Errorf("direct listener: %w", err)
	}
	defer listener.Close()
	registry := prometheus.NewRegistry()
	labelNames := []string{"source", "destination", "namespace"}
	directCounter := prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "m6_direct_requests_total",
		Help: "M6 Playwright direct request observations.",
	}, labelNames)
	directHistogram := prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Name:    "m6_direct_request_duration_seconds",
		Help:    "M6 Playwright direct request duration observations.",
		Buckets: []float64{0.01, 0.1, 1},
	}, labelNames)
	registry.MustRegister(directCounter, directHistogram)
	directServer := &http.Server{
		Handler:           promhttp.HandlerFor(registry, promhttp.HandlerOpts{}),
		ReadHeaderTimeout: 2 * time.Second,
	}
	serveErrors := make(chan error, 1)
	go func() {
		serveErrors <- directServer.Serve(listener)
	}()

	exporter, err := otlpmetrichttp.New(
		context.Background(),
		otlpmetrichttp.WithEndpoint(*otlpEndpoint),
		otlpmetrichttp.WithInsecure(),
		otlpmetrichttp.WithTimeout(2*time.Second),
	)
	if err != nil {
		return fmt.Errorf("OTLP exporter: %w", err)
	}
	meterProvider := sdkmetric.NewMeterProvider(
		sdkmetric.WithReader(sdkmetric.NewPeriodicReader(exporter, sdkmetric.WithInterval(200*time.Millisecond))),
		sdkmetric.WithView(sdkmetric.NewView(
			sdkmetric.Instrument{Name: "m6_otel_request_duration"},
			sdkmetric.Stream{Aggregation: sdkmetric.AggregationExplicitBucketHistogram{Boundaries: []float64{0.01, 0.1, 1}}},
		)),
	)
	meter := meterProvider.Meter("k8scnvs/m6-playwright")
	otelCounter, err := meter.Int64Counter("m6_otel_requests", otelmetric.WithDescription("M6 Playwright OTLP request observations."))
	if err != nil {
		return fmt.Errorf("OTel counter: %w", err)
	}
	otelHistogram, err := meter.Float64Histogram(
		"m6_otel_request_duration",
		otelmetric.WithDescription("M6 Playwright OTLP request duration observations."),
		otelmetric.WithUnit("s"),
	)
	if err != nil {
		return fmt.Errorf("OTel histogram: %w", err)
	}

	ctx, stopSignals := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stopSignals()
	attributes := otelmetric.WithAttributes(
		attribute.String("source", "web"),
		attribute.String("destination", "kubernetes"),
		attribute.String("namespace", "default"),
	)
	observe := func() {
		directCounter.WithLabelValues("web", "kubernetes", "default").Inc()
		directHistogram.WithLabelValues("web", "kubernetes", "default").Observe(0.04)
		otelCounter.Add(ctx, 1, attributes)
		otelHistogram.Record(ctx, 0.04, attributes)
	}
	observe()
	flushContext, cancelFlush := context.WithTimeout(context.Background(), 3*time.Second)
	flushErr := meterProvider.ForceFlush(flushContext)
	cancelFlush()
	if flushErr != nil {
		return fmt.Errorf("initial OTLP export: %w", flushErr)
	}
	content, err := json.Marshal(ready{DirectOrigin: "http://" + listener.Addr().String()})
	if err != nil {
		return fmt.Errorf("ready response: %w", err)
	}
	if err := isolate.WritePrivateFileAtomic(*readyFile, content); err != nil {
		return fmt.Errorf("ready file: %w", err)
	}
	log.Print("telemetry fixture ready")

	ticker := time.NewTicker(250 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case <-ticker.C:
			observe()
		case serveErr := <-serveErrors:
			if serveErr != nil && !errors.Is(serveErr, http.ErrServerClosed) {
				return fmt.Errorf("direct metrics server: %w", serveErr)
			}
			return nil
		case <-ctx.Done():
			shutdownContext, cancelShutdown := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancelShutdown()
			otelErr := meterProvider.Shutdown(shutdownContext)
			directErr := directServer.Shutdown(shutdownContext)
			return errors.Join(otelErr, directErr)
		}
	}
}
