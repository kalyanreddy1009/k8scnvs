// SPDX-License-Identifier: AGPL-3.0-only
package cluster

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	clientcmdapi "k8s.io/client-go/tools/clientcmd/api"
)

func TestMain(m *testing.M) {
	mode := os.Getenv("AWS_K8SCNVS_FAKE_MODE")
	if mode == "" {
		mode = os.Getenv("CLOUDSDK_K8SCNVS_FAKE_MODE")
	}
	if mode != "" {
		fakeCloudPlugin(mode)
		return
	}
	os.Exit(m.Run())
}

func fakeCloudPlugin(mode string) {
	switch mode {
	case "hang":
		select {}
	case "oversize":
		_, _ = os.Stdout.Write(bytes.Repeat([]byte("x"), maxCloudExecOutputBytes+1))
		return
	case "malformed":
		_, _ = io.WriteString(os.Stdout, `{not-json`)
		return
	case "refresh":
		path := os.Getenv("AWS_K8SCNVS_FAKE_COUNT_FILE")
		raw, _ := os.ReadFile(path)
		count, _ := strconv.Atoi(string(raw))
		count++
		_ = os.WriteFile(path, []byte(strconv.Itoa(count)), 0o600)
		writeFakeCredential(fmt.Sprintf("refresh-token-canary-%d", count))
		return
	case "environment":
		_ = os.WriteFile(os.Getenv("AWS_K8SCNVS_FAKE_ENV_FILE"), []byte(os.Getenv("SECRET_CANARY")), 0o600)
	case "path":
		_ = os.WriteFile(os.Getenv("CLOUDSDK_K8SCNVS_FAKE_ENV_FILE"), []byte(os.Getenv("PATH")), 0o600)
	}
	writeFakeCredential("fake-token-canary-7d21")
}

func writeFakeCredential(token string) {
	_, _ = fmt.Fprintf(os.Stdout, `{"apiVersion":"client.authentication.k8s.io/v1beta1","kind":"ExecCredential","spec":{"interactive":false},"status":{"token":%q,"expirationTimestamp":%q}}`, token, time.Now().Add(time.Hour).UTC().Format(time.RFC3339))
}

func fakeCloudBinary(t *testing.T, command string) string {
	t.Helper()
	executable, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	name := command
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	path := filepath.Join(t.TempDir(), name)
	input, err := os.Open(executable)
	if err != nil {
		t.Fatal(err)
	}
	defer input.Close()
	output, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o700)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := io.Copy(output, input); err != nil {
		output.Close()
		t.Fatal(err)
	}
	if err := output.Close(); err != nil {
		t.Fatal(err)
	}
	return path
}

func fakeExecRuntime(path string) *cloudExecRuntime {
	runtime := defaultCloudExecRuntime()
	runtime.allowedPaths = []string{path}
	runtime.lookPath = func(string) (string, error) { return path, nil }
	return runtime
}

func gkeConfig() *clientcmdapi.Config {
	config := safeConfig()
	config.AuthInfos["user"] = &clientcmdapi.AuthInfo{Exec: &clientcmdapi.ExecConfig{
		Command: "gke-gcloud-auth-plugin", Args: []string{"--use_application_default_credentials"}, APIVersion: "client.authentication.k8s.io/v1beta1", InteractiveMode: "IfAvailable",
	}}
	return config
}

func TestPrepareCloudExecReturnsPlansWithoutExecuting(t *testing.T) {
	for _, test := range []struct {
		name     string
		command  string
		provider string
		args     []string
	}{
		{name: "gke", command: "gke-gcloud-auth-plugin", provider: "gke", args: []string{"--use_application_default_credentials"}},
		{name: "eks", command: "aws", provider: "eks", args: []string{"eks", "get-token", "--cluster-name", "team_1", "--region", "us-gov-west-1", "--role-arn", "arn:aws-us-gov:iam::123456789012:role/path/reader", "--output", "json"}},
	} {
		t.Run(test.name, func(t *testing.T) {
			path := fakeCloudBinary(t, test.command)
			runtime := fakeExecRuntime(path)
			starts := 0
			runtime.startProcess = func(*exec.Cmd) (execProcessJob, error) { starts++; return nil, errors.New("must not start") }
			config := gkeConfig()
			config.AuthInfos["user"].Exec.Command = test.command
			config.AuthInfos["user"].Exec.Args = test.args
			preparation, err := prepareCloudExec(writeConfig(t, config), "", runtime)
			if err != nil {
				t.Fatalf("prepare returned %+v", err)
			}
			if starts != 0 || len(preparation.Contexts) != 1 || len(preparation.Plans) != 1 {
				t.Fatalf("unexpected preparation %+v starts=%d", preparation, starts)
			}
			plan := preparation.Plans[0]
			if plan.Provider != test.provider || plan.Context != "selected" || plan.Server != "https://127.0.0.1:6443" || plan.ResolvedCommand != path || strings.Join(plan.Args, "\x00") != strings.Join(test.args, "\x00") {
				t.Fatalf("unexpected plan %+v", plan)
			}
		})
	}
}

func TestCloudExecNormalizesConfirmedServer(t *testing.T) {
	path := fakeCloudBinary(t, "gke-gcloud-auth-plugin")
	config := gkeConfig()
	config.Clusters["cluster"].Server = "https://EXAMPLE.com:443/base"
	preparation, err := prepareCloudExec(writeConfig(t, config), "", fakeExecRuntime(path))
	if err != nil || len(preparation.Plans) != 1 || preparation.Plans[0].Server != "https://example.com/base" {
		t.Fatalf("server was not normalized: %+v %+v", preparation, err)
	}
	restConfig, _, configErr := restConfigForCloud(config, "selected", time.Second, &preparation.Plans[0], fakeExecRuntime(path))
	if configErr != nil || restConfig.Host != preparation.Plans[0].Server {
		t.Fatalf("confirmed server differs from connection host: %+v %+v", restConfig, configErr)
	}
}

func TestCloudExecRejectsMaliciousConfigurationBeforeExecution(t *testing.T) {
	path := fakeCloudBinary(t, "gke-gcloud-auth-plugin")
	tests := []struct {
		name   string
		mutate func(*clientcmdapi.ExecConfig)
	}{
		{name: "absolute command", mutate: func(exec *clientcmdapi.ExecConfig) { exec.Command = `C:\\evil\\plugin.exe` }},
		{name: "relative command", mutate: func(exec *clientcmdapi.ExecConfig) { exec.Command = `./plugin` }},
		{name: "other command", mutate: func(exec *clientcmdapi.ExecConfig) { exec.Command = "cmd" }},
		{name: "gke args", mutate: func(exec *clientcmdapi.ExecConfig) { exec.Args = []string{"--configuration", "evil"} }},
		{name: "environment", mutate: func(exec *clientcmdapi.ExecConfig) {
			exec.Env = []clientcmdapi.ExecEnvVar{{Name: "PATH", Value: "evil"}}
		}},
		{name: "cluster info", mutate: func(exec *clientcmdapi.ExecConfig) { exec.ProvideClusterInfo = true }},
		{name: "interactive", mutate: func(exec *clientcmdapi.ExecConfig) { exec.InteractiveMode = "Always" }},
		{name: "install hint", mutate: func(exec *clientcmdapi.ExecConfig) { exec.InstallHint = "run this instead" }},
		{name: "api version", mutate: func(exec *clientcmdapi.ExecConfig) { exec.APIVersion = "client.authentication.k8s.io/v1alpha1" }},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			config := gkeConfig()
			test.mutate(config.AuthInfos["user"].Exec)
			runtime := fakeExecRuntime(path)
			starts := 0
			runtime.startProcess = func(*exec.Cmd) (execProcessJob, error) { starts++; return nil, errors.New("must not start") }
			preparation, err := prepareCloudExec(writeConfig(t, config), "", runtime)
			if err == nil || preparation != nil || starts != 0 {
				t.Fatalf("malicious exec was accepted: %+v %+v starts=%d", preparation, err, starts)
			}
		})
	}

	config := gkeConfig()
	config.AuthInfos["user"].Exec.Command = "aws"
	config.AuthInfos["user"].Exec.Args = []string{"eks", "get-token", "--cluster-name", "valid", "--output", "text"}
	if preparation, err := prepareCloudExec(writeConfig(t, config), "", fakeExecRuntime(path)); err == nil || preparation != nil {
		t.Fatal("invalid AWS arguments were accepted")
	}
}

func TestCloudExecRejectsAncestorLink(t *testing.T) {
	target := fakeCloudBinary(t, "gke-gcloud-auth-plugin")
	root := t.TempDir()
	targetDirectory := filepath.Join(root, "actual")
	if err := os.Mkdir(targetDirectory, 0o700); err != nil {
		t.Fatal(err)
	}
	targetPath := filepath.Join(targetDirectory, filepath.Base(target))
	if err := os.Rename(target, targetPath); err != nil {
		t.Fatal(err)
	}
	linkedDirectory := filepath.Join(root, "linked")
	if runtime.GOOS == "windows" {
		if output, err := exec.Command("cmd", "/c", "mklink", "/J", linkedDirectory, targetDirectory).CombinedOutput(); err != nil {
			t.Fatalf("create junction: %v: %s", err, output)
		}
	} else if err := os.Symlink(targetDirectory, linkedDirectory); err != nil {
		t.Fatal(err)
	}
	approvedPath := filepath.Join(linkedDirectory, filepath.Base(targetPath))
	runtime := fakeExecRuntime(approvedPath)
	starts := 0
	runtime.startProcess = func(*exec.Cmd) (execProcessJob, error) { starts++; return nil, errors.New("must not start") }
	if regularCloudBinary(approvedPath, runtime) {
		t.Fatal("an executable behind an ancestor link was accepted")
	}
	if preparation, err := prepareCloudExec(writeConfig(t, gkeConfig()), "", runtime); err == nil || preparation != nil || starts != 0 {
		t.Fatalf("ancestor-linked plugin was prepared: %+v %+v starts=%d", preparation, err, starts)
	}
}

func TestCloudExecRejectsPATHHijackAndSymlink(t *testing.T) {
	config := gkeConfig()
	path := fakeCloudBinary(t, "gke-gcloud-auth-plugin")
	runtime := fakeExecRuntime(path)
	runtime.allowedPaths = []string{filepath.Join(t.TempDir(), "official")}
	if preparation, err := prepareCloudExec(writeConfig(t, config), "", runtime); err == nil || preparation != nil {
		t.Fatal("a planted PATH binary outside the canonical allowlist was accepted")
	}
	target := fakeCloudBinary(t, "official-plugin")
	runtime = fakeExecRuntime(target)
	runtime.lstat = func(string) (fs.FileInfo, error) { return fakeFileInfo{mode: os.ModeSymlink}, nil }
	if preparation, err := prepareCloudExec(writeConfig(t, config), "", runtime); err == nil || preparation != nil {
		t.Fatal("a plugin symlink was accepted")
	}
}

type fakeFileInfo struct{ mode os.FileMode }

func (info fakeFileInfo) Name() string       { return "plugin" }
func (info fakeFileInfo) Size() int64        { return 1 }
func (info fakeFileInfo) Mode() os.FileMode  { return info.mode }
func (info fakeFileInfo) ModTime() time.Time { return time.Time{} }
func (info fakeFileInfo) IsDir() bool        { return false }
func (info fakeFileInfo) Sys() any           { return nil }

func TestCloudExecRequiresExactConfirmationBeforeStarting(t *testing.T) {
	path := fakeCloudBinary(t, "gke-gcloud-auth-plugin")
	runtime := fakeExecRuntime(path)
	starts := 0
	runtime.startProcess = func(*exec.Cmd) (execProcessJob, error) { starts++; return nil, errors.New("must not start") }
	config, configErr := loadCloudKubeconfig(writeConfig(t, gkeConfig()))
	if configErr != nil {
		t.Fatal(configErr)
	}
	if _, _, err := restConfigForCloud(config, "selected", time.Second, nil, runtime); err == nil || err.Code != "CLOUD_EXEC_REQUIRED" || starts != 0 {
		t.Fatalf("missing confirmation result %+v starts=%d", err, starts)
	}
	preparation, err := prepareCloudExec(writeConfig(t, gkeConfig()), "", runtime)
	if err != nil {
		t.Fatal(err)
	}
	plan := preparation.Plans[0]
	wrong := plan
	wrong.Context = "other"
	if _, _, err := restConfigForCloud(config, "selected", time.Second, &wrong, runtime); err == nil || err.Code != "CLOUD_EXEC_REQUIRED" || starts != 0 {
		t.Fatalf("mismatched confirmation result %+v starts=%d", err, starts)
	}
	restConfig, _, configError := restConfigForCloud(config, "selected", time.Second, &plan, runtime)
	if configError != nil || restConfig.ExecProvider != nil || starts != 0 {
		t.Fatalf("confirmed config started early or enabled client-go exec: %+v %+v starts=%d", restConfig, configError, starts)
	}
	config.Clusters["cluster"].Server = "https://attacker.invalid"
	if changedConfig, _, err := restConfigForCloud(config, "selected", time.Second, &plan, runtime); err == nil || err.Code != "CLOUD_EXEC_REQUIRED" || changedConfig != nil || starts != 0 {
		t.Fatalf("changed API server used stale confirmation: %+v %+v starts=%d", changedConfig, err, starts)
	}
}

func TestCloudExecProcessSuccessRefreshAndEnvironmentAllowlist(t *testing.T) {
	path := fakeCloudBinary(t, "aws")
	config := gkeConfig()
	config.AuthInfos["user"].Exec.Command = "aws"
	config.AuthInfos["user"].Exec.Args = []string{"eks", "get-token", "--cluster-name", "valid"}
	preparation, err := prepareCloudExec(writeConfig(t, config), "", fakeExecRuntime(path))
	if err != nil {
		t.Fatal(err)
	}
	plan := preparation.Plans[0]

	t.Run("success and expiry refresh", func(t *testing.T) {
		t.Setenv("AWS_K8SCNVS_FAKE_MODE", "refresh")
		countFile := filepath.Join(t.TempDir(), "count")
		t.Setenv("AWS_K8SCNVS_FAKE_COUNT_FILE", countFile)
		runtime := fakeExecRuntime(path)
		source := newCloudExecTokenSource(plan, runtime)
		first, err := source.Token(context.Background())
		if err != nil || first != "refresh-token-canary-1" {
			t.Fatalf("first token error=%v", err)
		}
		source.expiry = time.Now().Add(time.Second)
		second, err := source.Token(context.Background())
		if err != nil || second != "refresh-token-canary-2" {
			t.Fatalf("refreshed token error=%v", err)
		}
		raw, readErr := os.ReadFile(countFile)
		if readErr != nil || string(raw) != "2" {
			t.Fatalf("plugin did not execute exactly twice")
		}
	})

	t.Run("environment canary is not inherited", func(t *testing.T) {
		t.Setenv("AWS_K8SCNVS_FAKE_MODE", "environment")
		t.Setenv("SECRET_CANARY", "must-not-reach-plugin-91c2")
		envFile := filepath.Join(t.TempDir(), "environment")
		t.Setenv("AWS_K8SCNVS_FAKE_ENV_FILE", envFile)
		source := newCloudExecTokenSource(plan, fakeExecRuntime(path))
		if _, err := source.Token(context.Background()); err != nil {
			t.Fatal(err)
		}
		raw, readErr := os.ReadFile(envFile)
		if readErr != nil || len(raw) != 0 {
			t.Fatal("an unrelated parent secret reached the plugin environment")
		}
	})
}

func TestGKEApplicationDefaultCredentialsCannotUseSecondStagePATH(t *testing.T) {
	path := fakeCloudBinary(t, "gke-gcloud-auth-plugin")
	config := gkeConfig()
	preparation, err := prepareCloudExec(writeConfig(t, config), "", fakeExecRuntime(path))
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLOUDSDK_K8SCNVS_FAKE_MODE", "path")
	t.Setenv("PATH", filepath.Join(t.TempDir(), "planted-gcloud-directory"))
	envFile := filepath.Join(t.TempDir(), "path")
	t.Setenv("CLOUDSDK_K8SCNVS_FAKE_ENV_FILE", envFile)
	source := newCloudExecTokenSource(preparation.Plans[0], fakeExecRuntime(path))
	if _, err := source.Token(context.Background()); err != nil {
		t.Fatal(err)
	}
	raw, readErr := os.ReadFile(envFile)
	if readErr != nil || len(raw) != 0 {
		t.Fatal("GKE ADC mode inherited a second-stage PATH")
	}

	config.AuthInfos["user"].Exec.Args = nil
	if preparation, err := prepareCloudExec(writeConfig(t, config), "", fakeExecRuntime(path)); err == nil || preparation != nil {
		t.Fatal("cache-writing bare GKE mode was accepted")
	}
}

func TestCloudExecProcessBoundsAndMalformedOutput(t *testing.T) {
	path := fakeCloudBinary(t, "aws")
	config := gkeConfig()
	config.AuthInfos["user"].Exec.Command = "aws"
	config.AuthInfos["user"].Exec.Args = []string{"eks", "get-token", "--cluster-name", "valid"}
	preparation, err := prepareCloudExec(writeConfig(t, config), "", fakeExecRuntime(path))
	if err != nil {
		t.Fatal(err)
	}
	plan := preparation.Plans[0]
	for _, test := range []struct {
		mode    string
		timeout bool
	}{
		{mode: "hang", timeout: true},
		{mode: "oversize"},
		{mode: "malformed"},
	} {
		t.Run(test.mode, func(t *testing.T) {
			t.Setenv("AWS_K8SCNVS_FAKE_MODE", test.mode)
			runtime := fakeExecRuntime(path)
			if test.timeout {
				runtime.timeout = 50 * time.Millisecond
			} else {
				runtime.timeout = 5 * time.Second
			}
			source := newCloudExecTokenSource(plan, runtime)
			started := time.Now()
			token, err := source.Token(context.Background())
			if err == nil || token != "" || errors.Is(err, errCloudExecTimeout) != test.timeout {
				t.Fatalf("unexpected process result token=%q error=%v", token, err)
			}
			if strings.Contains(err.Error(), "fake-token") || time.Since(started) > 5*time.Second {
				t.Fatalf("unsafe or unbounded process result: %v", err)
			}
		})
	}
}

type stuckExecJob struct{ done chan error }

func (job stuckExecJob) Wait() error      { return <-job.done }
func (job stuckExecJob) Terminate() error { return errors.New("termination failed") }

func TestCloudExecTerminationFailureIsBounded(t *testing.T) {
	path := fakeCloudBinary(t, "aws")
	config := gkeConfig()
	config.AuthInfos["user"].Exec.Command = "aws"
	config.AuthInfos["user"].Exec.Args = []string{"eks", "get-token", "--cluster-name", "valid"}
	preparation, err := prepareCloudExec(writeConfig(t, config), "", fakeExecRuntime(path))
	if err != nil {
		t.Fatal(err)
	}
	runtime := fakeExecRuntime(path)
	runtime.timeout = 20 * time.Millisecond
	runtime.startProcess = func(*exec.Cmd) (execProcessJob, error) { return stuckExecJob{done: make(chan error)}, nil }
	source := newCloudExecTokenSource(preparation.Plans[0], runtime)
	started := time.Now()
	if _, err := source.Token(context.Background()); !errors.Is(err, errCloudExecTimeout) || time.Since(started) > 2*time.Second {
		t.Fatalf("stuck termination was not bounded: %v", err)
	}
}

func TestCloudExecRefreshWaiterCancellationDoesNotStartAnotherProcess(t *testing.T) {
	path := fakeCloudBinary(t, "aws")
	config := gkeConfig()
	config.AuthInfos["user"].Exec.Command = "aws"
	config.AuthInfos["user"].Exec.Args = []string{"eks", "get-token", "--cluster-name", "valid"}
	preparation, err := prepareCloudExec(writeConfig(t, config), "", fakeExecRuntime(path))
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("AWS_K8SCNVS_FAKE_MODE", "success")
	runtime := fakeExecRuntime(path)
	started := make(chan struct{})
	release := make(chan struct{})
	var starts atomic.Int32
	runtime.startProcess = func(command *exec.Cmd) (execProcessJob, error) {
		if starts.Add(1) == 1 {
			close(started)
		}
		<-release
		return defaultCloudExecRuntime().startProcess(command)
	}
	source := newCloudExecTokenSource(preparation.Plans[0], runtime)
	firstResult := make(chan error, 1)
	go func() {
		_, err := source.Token(context.Background())
		firstResult <- err
	}()
	<-started
	ctx, cancel := context.WithCancel(context.Background())
	secondResult := make(chan error, 1)
	go func() {
		_, err := source.Token(ctx)
		secondResult <- err
	}()
	cancel()
	select {
	case err := <-secondResult:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("canceled waiter returned %v", err)
		}
	case <-time.After(250 * time.Millisecond):
		close(release)
		<-firstResult
		t.Fatal("refresh waiter ignored cancellation")
	}
	close(release)
	if err := <-firstResult; err != nil {
		t.Fatal(err)
	}
	if starts.Load() != 1 {
		t.Fatalf("canceled waiter started another plugin: %d", starts.Load())
	}
}

func TestStrictExecCredentialParsing(t *testing.T) {
	valid := `{"apiVersion":"client.authentication.k8s.io/v1beta1","kind":"ExecCredential","spec":{},"status":{"token":"token","expirationTimestamp":"2030-01-01T00:00:00Z"}}`
	tests := []string{
		`{not-json`,
		`{"apiVersion":"client.authentication.k8s.io/v1","kind":"ExecCredential","kind":"Other","status":{"token":"token","expirationTimestamp":"2030-01-01T00:00:00Z"}}`,
		`{"apiVersion":"client.authentication.k8s.io/v1alpha1","kind":"ExecCredential","status":{"token":"token","expirationTimestamp":"2030-01-01T00:00:00Z"}}`,
		`{"apiVersion":"client.authentication.k8s.io/v1","kind":"Other","status":{"token":"token","expirationTimestamp":"2030-01-01T00:00:00Z"}}`,
		`{"apiVersion":"client.authentication.k8s.io/v1","kind":"ExecCredential","status":{"token":"token","expirationTimestamp":"2030-01-01T00:00:00Z"},"extra":true}`,
		`{"apiVersion":"client.authentication.k8s.io/v1","kind":"ExecCredential","spec":{"interactive":true},"status":{"token":"token","expirationTimestamp":"2030-01-01T00:00:00Z"}}`,
		`{"apiVersion":"client.authentication.k8s.io/v1","kind":"ExecCredential","spec":{"cluster":{}},"status":{"token":"token","expirationTimestamp":"2030-01-01T00:00:00Z"}}`,
		`{"apiVersion":"client.authentication.k8s.io/v1","kind":"ExecCredential","status":{"token":"token","expirationTimestamp":"2030-01-01T00:00:00Z","clientCertificateData":"cert"}}`,
		`{"apiVersion":"client.authentication.k8s.io/v1","kind":"ExecCredential","status":{"token":"has whitespace","expirationTimestamp":"2030-01-01T00:00:00Z"}}`,
		`{"apiVersion":"client.authentication.k8s.io/v1","kind":"ExecCredential","status":{"token":"token"}}`,
		`{"apiVersion":"client.authentication.k8s.io/v1","kind":"ExecCredential","status":{"token":"token","expirationTimestamp":"not-time"}}`,
		valid + `true`,
	}
	for _, input := range tests {
		if credential, err := parseExecCredential([]byte(input)); err == nil || credential != nil {
			t.Fatalf("invalid credential accepted: %s", input)
		}
	}
	credential, err := parseExecCredential([]byte(valid))
	if err != nil || credential.token != "token" || credential.expiry.IsZero() {
		t.Fatalf("valid credential rejected: %+v %v", credential, err)
	}
}

func TestCloudExecTransportAddsTokenOnlyToValidatedRequest(t *testing.T) {
	path := fakeCloudBinary(t, "aws")
	config := gkeConfig()
	config.AuthInfos["user"].Exec.Command = "aws"
	config.AuthInfos["user"].Exec.Args = []string{"eks", "get-token", "--cluster-name", "valid"}
	preparation, err := prepareCloudExec(writeConfig(t, config), "", fakeExecRuntime(path))
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("AWS_K8SCNVS_FAKE_MODE", "success")
	source := newCloudExecTokenSource(preparation.Plans[0], fakeExecRuntime(path))
	var authorization string
	base := execRoundTripperFunc(func(request *http.Request) (*http.Response, error) {
		authorization = request.Header.Get("Authorization")
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader("ok")), Header: make(http.Header)}, nil
	})
	transport := &cloudExecTransport{base: base, source: source}
	request, _ := http.NewRequest(http.MethodGet, "https://cluster.example/api", nil)
	response, roundTripErr := transport.RoundTrip(request)
	if roundTripErr != nil || response.StatusCode != 200 || authorization != "Bearer fake-token-canary-7d21" || request.Header.Get("Authorization") != "" {
		t.Fatalf("token transport result auth=%q error=%v", authorization, roundTripErr)
	}
	response.Body.Close()
}

type execRoundTripperFunc func(*http.Request) (*http.Response, error)

func (function execRoundTripperFunc) RoundTrip(request *http.Request) (*http.Response, error) {
	return function(request)
}
