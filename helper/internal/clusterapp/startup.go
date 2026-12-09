// SPDX-License-Identifier: AGPL-3.0-only
package clusterapp

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"k8scnvs.local/helper/internal/isolate"
)

type Session struct {
	Origin       string `json:"origin"`
	URL          string `json:"url"`
	SessionToken string `json:"sessionToken"`
}

type runningHelper struct {
	listener net.Listener
	server   *http.Server
	serveErr chan error
}

func generateSessionToken() (string, error) {
	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(secret), nil
}

func startHelper(origin, sessionPath string, port int, output io.Writer) (*runningHelper, error) {
	return startHelperWithTelemetry(origin, sessionPath, port, "", "", output)
}

func startHelperWithTelemetry(origin, sessionPath string, port int, prometheusURL, openTelemetryURL string, output io.Writer) (*runningHelper, error) {
	if !validBrowserOrigin(origin) || sessionPath == "" || port < 0 || port > 65535 {
		return nil, errors.New("invalid cluster helper startup options")
	}
	listener, err := net.Listen("tcp4", fmt.Sprintf("127.0.0.1:%d", port))
	if err != nil {
		return nil, errors.New("could not bind the loopback listener")
	}
	ok := false
	defer func() {
		if !ok {
			_ = listener.Close()
		}
	}()
	token, err := generateSessionToken()
	if err != nil {
		return nil, errors.New("could not generate session authentication")
	}
	actualPort := listener.Addr().(*net.TCPAddr).Port
	application, err := NewServer(ServerConfig{Origin: origin, SessionToken: token, Port: actualPort, TelemetryPrometheusURL: prometheusURL, TelemetryOpenTelemetryURL: openTelemetryURL})
	if err != nil {
		return nil, errors.New("could not initialize the cluster helper")
	}
	session := Session{Origin: origin, URL: fmt.Sprintf("http://127.0.0.1:%d", actualPort), SessionToken: token}
	content, err := json.Marshal(session)
	if err != nil {
		return nil, errors.New("could not encode session pairing")
	}
	if err := isolate.WritePrivateFileAtomic(sessionPath, content); err != nil {
		return nil, errors.New("could not write session pairing securely")
	}
	httpServer := &http.Server{
		Handler: application, ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout: 15 * time.Second, WriteTimeout: 15 * time.Second,
		IdleTimeout: 30 * time.Second, MaxHeaderBytes: 16 << 10,
		ErrorLog: log.New(io.Discard, "", 0),
	}
	running := &runningHelper{listener: listener, server: httpServer, serveErr: make(chan error, 1)}
	go func() {
		err := httpServer.Serve(listener)
		if errors.Is(err, http.ErrServerClosed) {
			err = nil
		}
		running.serveErr <- err
	}()
	_, _ = fmt.Fprintf(output, "k8scnvs cluster helper listening on %s\n", session.URL)
	ok = true
	return running, nil
}

func (running *runningHelper) Close() error {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return running.server.Shutdown(ctx)
}

func Main(args []string, stdout, stderr io.Writer) int {
	flags := flag.NewFlagSet("k8scnvs-cluster-helper", flag.ContinueOnError)
	flags.SetOutput(stderr)
	origin := flags.String("origin", "", "exact browser origin")
	sessionPath := flags.String("session-file", "", "private session pairing file")
	port := flags.Int("port", 0, "loopback port (0 selects an ephemeral port)")
	prometheusURL := flags.String("telemetry-prometheus-url", "", "approved literal-loopback Prometheus origin with explicit port")
	openTelemetryURL := flags.String("telemetry-opentelemetry-url", "", "approved literal-loopback OpenTelemetry Prometheus origin with explicit port")
	if err := flags.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return 0
		}
		return 2
	}
	if flags.NArg() != 0 {
		_, _ = fmt.Fprintln(stderr, "unexpected positional arguments")
		return 2
	}
	running, err := startHelperWithTelemetry(*origin, *sessionPath, *port, *prometheusURL, *openTelemetryURL, stdout)
	if err != nil {
		_, _ = fmt.Fprintln(stderr, "cluster helper startup failed")
		return 1
	}
	signals, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	select {
	case <-signals.Done():
	case err := <-running.serveErr:
		if err != nil {
			_, _ = fmt.Fprintln(stderr, "cluster helper listener stopped unexpectedly")
			_ = running.Close()
			return 1
		}
		return 0
	}
	if err := running.Close(); err != nil {
		_, _ = fmt.Fprintln(stderr, "cluster helper shutdown failed")
		return 1
	}
	return 0
}
