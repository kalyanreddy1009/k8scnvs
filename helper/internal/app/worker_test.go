package app

import (
	"bytes"
	"context"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"kubecanvas.local/helper/internal/isolate"
)

func TestMain(m *testing.M) {
	if os.Getenv("KUBECANVAS_RENDER_WORKER_TEST") == "1" {
		mode := os.Getenv("KUBECANVAS_TEST_WORKER_MODE")
		if mode != "" {
			os.Exit(runTestWorkerMode(mode))
		}
		code := RunRenderWorker(os.Stdin, os.Stdout)
		if name := os.Getenv("KUBECANVAS_TEST_WORKER_OUTPUT"); name != "" {
			_ = os.WriteFile(name, []byte("worker ran"), 0o600)
		}
		os.Exit(code)
	}
	renderWorkerCommand = func() (*exec.Cmd, error) {
		command := exec.Command(os.Args[0], "-test.run=^$")
		command.Env = append(os.Environ(), "KUBECANVAS_RENDER_WORKER_TEST=1", "KUBECANVAS_TEST_WORKER_MODE=")
		return command, nil
	}
	os.Exit(m.Run())
}

func runTestWorkerMode(mode string) int {
	switch mode {
	case "hang", "grandchild":
		for {
			time.Sleep(time.Second)
		}
	case "large":
		_, _ = os.Stdout.Write(bytes.Repeat([]byte("x"), maxWorkerResponseBytes+1))
		return 0
	case "allocate":
		if err := isolate.SetRenderWorkerLimits(); err != nil {
			return 2
		}
		allocation := make([]byte, isolate.RenderWorkerMemoryBytes+(128<<20))
		allocation[0] = 1
		allocation[len(allocation)-1] = 1
		if name := os.Getenv("KUBECANVAS_TEST_WORKER_OUTPUT"); name != "" {
			_ = os.WriteFile(name, []byte("allocation completed"), 0o600)
		}
		return 0
	case "tree":
		command := exec.Command(os.Args[0], "-test.run=^$")
		command.Env = append(os.Environ(), "KUBECANVAS_RENDER_WORKER_TEST=1", "KUBECANVAS_TEST_WORKER_MODE=grandchild", "KUBECANVAS_TEST_WORKER_OUTPUT=")
		if err := command.Start(); err != nil {
			return 2
		}
		if name := os.Getenv("KUBECANVAS_TEST_WORKER_OUTPUT"); name != "" {
			_ = os.WriteFile(name, []byte(strconv.Itoa(command.Process.Pid)), 0o600)
		}
		for {
			time.Sleep(time.Second)
		}
	default:
		return 2
	}
}

func useTestWorkerMode(t *testing.T, mode, outputName string) {
	t.Helper()
	previous := renderWorkerCommand
	renderWorkerCommand = func() (*exec.Cmd, error) {
		command := exec.Command(os.Args[0], "-test.run=^$")
		command.Env = append(os.Environ(), "KUBECANVAS_RENDER_WORKER_TEST=1",
			"KUBECANVAS_TEST_WORKER_MODE="+mode, "KUBECANVAS_TEST_WORKER_OUTPUT="+outputName)
		return command, nil
	}
	t.Cleanup(func() { renderWorkerCommand = previous })
}

func TestWorkerEnvironmentIsScrubbed(t *testing.T) {
	jobDir, err := isolate.NewDir("worker-env-test-")
	if err != nil {
		t.Fatal(err)
	}
	defer jobDir.Remove()
	t.Setenv("SECRET_CREDENTIAL", "must-not-inherit")
	environment := renderWorkerEnvironment(jobDir)
	joined := strings.Join(environment, "\n")
	if strings.Contains(joined, "SECRET_CREDENTIAL") || strings.Contains(joined, "must-not-inherit") {
		t.Fatal("worker inherited a secret environment value")
	}
	if !strings.Contains(joined, "HOME="+jobDir.Root()) || !strings.Contains(joined, "TMPDIR="+jobDir.Root()) || !slices.Contains(environment, "PATH=") {
		t.Fatalf("worker did not receive a minimal job-local environment: %v", environment)
	}
}

func TestProductionServerUsesIsolatedWorker(t *testing.T) {
	observer := t.TempDir() + "/worker-observed"
	useTestWorkerMode(t, "", observer)
	_, testServer, client := newTestServer(t, ServerConfig{})
	req := helmRequest([]VirtualFile{
		{Path: "chart/Chart.yaml", Source: "apiVersion: v2\nname: demo\nversion: 0.1.0\n"},
		{Path: "chart/templates/configmap.yaml", Source: "apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: isolated\n"},
	})
	response, body := requestJSON(t, client, testServer.URL+"/v1/render/helm", http.MethodPost, marshalEnvelope(t, req), nil)
	if response.StatusCode != http.StatusOK {
		t.Fatalf("isolated HTTP render failed with %d", response.StatusCode)
	}
	if content, err := os.ReadFile(observer); err != nil || string(content) != "worker ran" {
		t.Fatal("production server did not execute the isolated test worker")
	}
	if !bytes.Contains(body, []byte("kind: ConfigMap")) {
		t.Fatal("isolated worker did not return rendered content")
	}
}

func TestWorkerTimeoutTerminatesAndCleansJobDirectory(t *testing.T) {
	useTestWorkerMode(t, "hang", "")
	before := renderDirectorySnapshot(t)
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	started := time.Now()
	got, err := renderRequest(ctx, helmRequest([]VirtualFile{{Path: "chart/Chart.yaml", Source: "apiVersion: v2\nname: demo\nversion: 0.1.0\n"}}))
	if got != nil {
		t.Fatal("timed out worker returned rendered output")
	}
	assertErrorCode(t, err, "DEADLINE_EXCEEDED")
	if elapsed := time.Since(started); elapsed > 5*time.Second {
		t.Fatalf("worker cancellation took too long: %v", elapsed)
	}
	assertNoNewRenderDirectories(t, before)
}

func TestWorkerRejectsOversizedOutputAndCleansJobDirectory(t *testing.T) {
	useTestWorkerMode(t, "large", "")
	before := renderDirectorySnapshot(t)
	got, err := renderRequest(context.Background(), helmRequest([]VirtualFile{{Path: "chart/Chart.yaml", Source: "apiVersion: v2\nname: demo\nversion: 0.1.0\n"}}))
	if got != nil {
		t.Fatal("oversized worker output returned rendered documents")
	}
	assertErrorCode(t, err, "OUTPUT_TOO_LARGE")
	assertNoNewRenderDirectories(t, before)
}

func TestHostileHelmRepeatIsBoundedInsideWorker(t *testing.T) {
	const canary = "LARGE-REPEAT-CANARY"
	req := helmRequest([]VirtualFile{
		{Path: "chart/Chart.yaml", Source: "apiVersion: v2\nname: demo\nversion: 0.1.0\n"},
		{Path: "chart/templates/large.yaml", Source: "apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: large\ndata:\n  value: '{{ repeat 256 \"" + strings.Repeat("x", 64<<10) + "\" }}'\n  canary: " + canary + "\n"},
	})
	got, err := renderRequest(context.Background(), req)
	if got != nil {
		t.Fatal("hostile large repeat returned rendered documents")
	}
	assertErrorCode(t, err, "OUTPUT_TOO_LARGE")
	if strings.Contains(err.Message, canary) {
		t.Fatal("large repeat failure echoed source content")
	}
}

func assertNoNewRenderDirectories(t *testing.T, before map[string]bool) {
	t.Helper()
	after := renderDirectorySnapshot(t)
	for name := range after {
		if !before[name] {
			t.Fatal("render worker left a new job directory")
		}
	}
}

func readTestWorkerPID(name string) (int, error) {
	content, err := os.ReadFile(name)
	if err != nil {
		return 0, err
	}
	pid, err := strconv.Atoi(string(content))
	if err != nil || pid <= 0 {
		return 0, fmt.Errorf("invalid worker descendant pid")
	}
	return pid, nil
}
