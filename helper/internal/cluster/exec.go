// SPDX-License-Identifier: AGPL-3.0-only
package cluster

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
	"unicode"

	clientcmdapi "k8s.io/client-go/tools/clientcmd/api"
	"k8scnvs.local/helper/internal/isolate"
)

const (
	maxCloudExecOutputBytes = 64 << 10
	maxCloudExecTokenBytes  = 4096
	cloudExecRefreshBefore  = 30 * time.Second
)

var (
	errCloudExec        = errors.New("cloud exec credential failed")
	errCloudExecTimeout = errors.New("cloud exec credential timed out")
)

type CloudExecPlan struct {
	Provider        string   `json:"provider"`
	Context         string   `json:"context"`
	Server          string   `json:"server"`
	ResolvedCommand string   `json:"resolvedCommand"`
	Args            []string `json:"args"`
}

type CloudExecPreparation struct {
	Contexts []Context       `json:"contexts"`
	Plans    []CloudExecPlan `json:"plans"`
}

type execProcessJob interface {
	Wait() error
	Terminate() error
}

type cloudExecRuntime struct {
	lookPath     func(string) (string, error)
	lstat        func(string) (fs.FileInfo, error)
	allowedPaths []string
	startProcess func(*exec.Cmd) (execProcessJob, error)
	timeout      time.Duration
	now          func() time.Time
}

func defaultCloudExecRuntime() *cloudExecRuntime {
	allowed := []string{}
	if runtime.GOOS == "windows" {
		allowed = []string{
			`C:\Program Files (x86)\Google\Cloud SDK\google-cloud-sdk\bin\gke-gcloud-auth-plugin.exe`,
			`C:\Program Files\Google\Cloud SDK\google-cloud-sdk\bin\gke-gcloud-auth-plugin.exe`,
			`C:\Program Files\Amazon\AWSCLIV2\aws.exe`,
		}
	} else {
		allowed = []string{
			"/usr/local/google-cloud-sdk/bin/gke-gcloud-auth-plugin",
			"/opt/google-cloud-sdk/bin/gke-gcloud-auth-plugin",
			"/usr/lib/google-cloud-sdk/bin/gke-gcloud-auth-plugin",
			"/usr/local/bin/aws",
			"/usr/bin/aws",
			"/usr/local/aws-cli/v2/current/bin/aws",
		}
	}
	return &cloudExecRuntime{
		lookPath: exec.LookPath, lstat: os.Lstat, allowedPaths: allowed,
		startProcess: func(command *exec.Cmd) (execProcessJob, error) { return isolate.StartProcessJob(command) },
		timeout:      10 * time.Second, now: time.Now,
	}
}

func cloudExecInvalid() *Error {
	return failure("CLOUD_EXEC_INVALID", "cloud exec configuration is not allowlisted")
}

func cloudExecShape(config *clientcmdapi.ExecConfig) (string, []string, bool) {
	if config == nil || config.APIVersion != "client.authentication.k8s.io/v1" && config.APIVersion != "client.authentication.k8s.io/v1beta1" ||
		len(config.Env) != 0 || config.ProvideClusterInfo || config.Config != nil || config.InstallHint != "" ||
		config.InteractiveMode != "" && config.InteractiveMode != "IfAvailable" {
		return "", nil, false
	}
	switch config.Command {
	case "gke-gcloud-auth-plugin":
		// Upstream bare mode invokes gcloud and writes a token cache. ADC mode does neither.
		if len(config.Args) != 1 || config.Args[0] != "--use_application_default_credentials" {
			return "", nil, false
		}
		return "gke", append([]string{}, config.Args...), true
	case "aws":
		if validAWSExecArgs(config.Args) {
			return "eks", append([]string{}, config.Args...), true
		}
	}
	return "", nil, false
}

func validAWSExecArgs(args []string) bool {
	if len(args) < 4 || args[0] != "eks" || args[1] != "get-token" || args[2] != "--cluster-name" || !validEKSClusterName(args[3]) {
		return false
	}
	seen := map[string]bool{}
	for index := 4; index < len(args); index += 2 {
		if index+1 >= len(args) {
			return false
		}
		name, value := args[index], args[index+1]
		if seen[name] {
			return false
		}
		seen[name] = true
		switch name {
		case "--region":
			if !validAWSRegion(value) {
				return false
			}
		case "--role-arn":
			if !validAWSRoleARN(value) {
				return false
			}
		case "--output":
			if value != "json" {
				return false
			}
		default:
			return false
		}
	}
	return true
}

func validEKSClusterName(value string) bool {
	if len(value) < 1 || len(value) > 100 || !isAlphaNumeric(value[0]) {
		return false
	}
	for index := 1; index < len(value); index++ {
		if !isAlphaNumeric(value[index]) && value[index] != '-' && value[index] != '_' {
			return false
		}
	}
	return true
}

func isAlphaNumeric(value byte) bool {
	return value >= 'a' && value <= 'z' || value >= 'A' && value <= 'Z' || value >= '0' && value <= '9'
}

func validAWSRegion(value string) bool {
	parts := strings.Split(value, "-")
	if len(parts) < 3 || len(parts) > 4 || len(parts[0]) != 2 || !allLowerLetters(parts[0]) {
		return false
	}
	for _, part := range parts[1 : len(parts)-1] {
		if !allLowerLetters(part) {
			return false
		}
	}
	last := parts[len(parts)-1]
	return len(last) == 1 && last[0] >= '0' && last[0] <= '9'
}

func allLowerLetters(value string) bool {
	if value == "" {
		return false
	}
	for index := range value {
		if value[index] < 'a' || value[index] > 'z' {
			return false
		}
	}
	return true
}

func validAWSRoleARN(value string) bool {
	if len(value) > 1024 {
		return false
	}
	parts := strings.Split(value, ":")
	if len(parts) != 6 || parts[0] != "arn" || parts[2] != "iam" || parts[3] != "" || len(parts[4]) != 12 || !strings.HasPrefix(parts[5], "role/") {
		return false
	}
	switch parts[1] {
	case "aws", "aws-us-gov", "aws-cn", "aws-iso", "aws-iso-b":
	default:
		return false
	}
	for _, character := range parts[4] {
		if character < '0' || character > '9' {
			return false
		}
	}
	role := strings.TrimPrefix(parts[5], "role/")
	if role == "" {
		return false
	}
	for index := range role {
		character := role[index]
		if !isAlphaNumeric(character) && !strings.ContainsRune("+=,.@_/-", rune(character)) {
			return false
		}
	}
	return true
}

func validCloudExecAuth(auth *clientcmdapi.AuthInfo) bool {
	if auth == nil || auth.Exec == nil || auth.AuthProvider != nil || auth.Token != "" || auth.TokenFile != "" || auth.Username != "" || auth.Password != "" ||
		auth.ClientCertificate != "" || auth.ClientKey != "" || len(auth.ClientCertificateData) != 0 || len(auth.ClientKeyData) != 0 {
		return false
	}
	_, _, valid := cloudExecShape(auth.Exec)
	return valid
}

func canonicalCloudPath(path string) string {
	path = filepath.Clean(path)
	if runtime.GOOS == "windows" {
		return strings.ToLower(path)
	}
	return path
}

func allowedCloudPath(path string, runtimeOptions *cloudExecRuntime) bool {
	canonical := canonicalCloudPath(path)
	for _, allowed := range runtimeOptions.allowedPaths {
		if canonical == canonicalCloudPath(allowed) {
			return true
		}
	}
	return false
}

func regularCloudBinary(path string, runtimeOptions *cloudExecRuntime) bool {
	if !allowedCloudPath(path, runtimeOptions) {
		return false
	}
	info, err := runtimeOptions.lstat(path)
	if err != nil || !info.Mode().IsRegular() || info.Mode()&os.ModeSymlink != 0 {
		return false
	}
	resolved, err := filepath.EvalSymlinks(path)
	// EvalSymlinks also expands Windows 8.3 short names, so compare against the long form of the
	// original path; a symlink or junction still resolves elsewhere and is rejected.
	return err == nil && canonicalCloudPath(resolved) == canonicalCloudPath(expandShortPath(path))
}

func resolveCloudExecPlan(config *clientcmdapi.ExecConfig, contextName, server string, runtimeOptions *cloudExecRuntime) (CloudExecPlan, *Error) {
	provider, args, valid := cloudExecShape(config)
	normalizedServer, _, validServer := normalizedServerURL(server)
	if !valid || !validServer {
		return CloudExecPlan{}, cloudExecInvalid()
	}
	resolved, err := runtimeOptions.lookPath(config.Command)
	if err != nil || resolved != filepath.Clean(resolved) || !regularCloudBinary(resolved, runtimeOptions) {
		return CloudExecPlan{}, failure("CLOUD_EXEC_INVALID", "an approved cloud plugin could not be resolved safely")
	}
	return CloudExecPlan{Provider: provider, Context: contextName, Server: normalizedServer, ResolvedCommand: resolved, Args: args}, nil
}

func PrepareCloudExec(kubeconfig, contextName string) (*CloudExecPreparation, *Error) {
	return prepareCloudExec(kubeconfig, contextName, defaultCloudExecRuntime())
}

func prepareCloudExec(kubeconfig, contextName string, runtimeOptions *cloudExecRuntime) (*CloudExecPreparation, *Error) {
	config, configErr := loadCloudKubeconfig(kubeconfig)
	if configErr != nil {
		return nil, configErr
	}
	if contextName != "" && config.Contexts[contextName] == nil {
		return nil, failure("UNKNOWN_CONTEXT", "requested kubeconfig context does not exist")
	}
	contexts := sortedContexts(config)
	preparation := &CloudExecPreparation{Contexts: contexts, Plans: []CloudExecPlan{}}
	for _, context := range contexts {
		if contextName != "" && context.Name != contextName {
			continue
		}
		auth := config.AuthInfos[config.Contexts[context.Name].AuthInfo]
		if auth.Exec == nil {
			continue
		}
		cluster := config.Clusters[config.Contexts[context.Name].Cluster]
		plan, planErr := resolveCloudExecPlan(auth.Exec, context.Name, cluster.Server, runtimeOptions)
		if planErr != nil {
			return nil, planErr
		}
		preparation.Plans = append(preparation.Plans, plan)
	}
	return preparation, nil
}

func cloudExecPlansEqual(left, right CloudExecPlan) bool {
	if left.Provider != right.Provider || left.Context != right.Context || left.Server != right.Server || left.ResolvedCommand != right.ResolvedCommand || len(left.Args) != len(right.Args) {
		return false
	}
	for index := range left.Args {
		if left.Args[index] != right.Args[index] {
			return false
		}
	}
	return true
}

type cloudExecCredential struct {
	token  string
	expiry time.Time
}

type cloudExecTokenSource struct {
	mu      sync.Mutex
	plan    CloudExecPlan
	runtime *cloudExecRuntime
	token   string
	expiry  time.Time
	refresh chan struct{}
}

func newCloudExecTokenSource(plan CloudExecPlan, runtimeOptions *cloudExecRuntime) *cloudExecTokenSource {
	return &cloudExecTokenSource{plan: plan, runtime: runtimeOptions}
}

func (source *cloudExecTokenSource) Token(ctx context.Context) (string, error) {
	if err := ctx.Err(); err != nil {
		return "", err
	}
	for {
		source.mu.Lock()
		now := source.runtime.now()
		if source.token != "" && now.Before(source.expiry.Add(-cloudExecRefreshBefore)) {
			token := source.token
			source.mu.Unlock()
			return token, nil
		}
		if source.refresh != nil {
			done := source.refresh
			source.mu.Unlock()
			select {
			case <-done:
			case <-ctx.Done():
				return "", ctx.Err()
			}
			if err := ctx.Err(); err != nil {
				return "", err
			}
			continue
		}
		done := make(chan struct{})
		source.refresh = done
		source.mu.Unlock()

		credential, err := executeCloudPlugin(ctx, source.plan, source.runtime)
		source.mu.Lock()
		if err == nil {
			if credential.token == "" || !credential.expiry.After(source.runtime.now()) {
				err = errCloudExec
			} else {
				source.token = credential.token
				source.expiry = credential.expiry
			}
		}
		token := source.token
		close(done)
		source.refresh = nil
		source.mu.Unlock()
		if err != nil {
			return "", err
		}
		return token, nil
	}
}

type cloudExecTransport struct {
	base   http.RoundTripper
	source *cloudExecTokenSource
}

func (transport *cloudExecTransport) RoundTrip(request *http.Request) (*http.Response, error) {
	token, err := transport.source.Token(request.Context())
	if err != nil {
		return nil, err
	}
	clone := request.Clone(request.Context())
	clone.Header = request.Header.Clone()
	clone.Header.Set("Authorization", "Bearer "+token)
	return transport.base.RoundTrip(clone)
}

func (transport *cloudExecTransport) CloseIdleConnections() {
	if closer, ok := transport.base.(interface{ CloseIdleConnections() }); ok {
		closer.CloseIdleConnections()
	}
}

type boundedCloudExecOutput struct {
	buffer   bytes.Buffer
	overflow bool
}

func (output *boundedCloudExecOutput) Write(content []byte) (int, error) {
	original := len(content)
	available := maxCloudExecOutputBytes - output.buffer.Len()
	if available > 0 {
		if len(content) > available {
			content = content[:available]
		}
		_, _ = output.buffer.Write(content)
	}
	if original > available {
		output.overflow = true
	}
	return original, nil
}

func executeCloudPlugin(ctx context.Context, plan CloudExecPlan, runtimeOptions *cloudExecRuntime) (*cloudExecCredential, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	normalizedServer, _, validServer := normalizedServerURL(plan.Server)
	if plan.Context == "" || !validServer || normalizedServer != plan.Server || !regularCloudBinary(plan.ResolvedCommand, runtimeOptions) {
		return nil, errCloudExec
	}
	execContext, cancel := context.WithTimeout(ctx, runtimeOptions.timeout)
	defer cancel()
	command := exec.CommandContext(execContext, plan.ResolvedCommand, plan.Args...)
	command.Env = cloudExecEnvironment(os.Environ())
	if plan.Provider == "gke" {
		// The allowed ADC provider must never resolve a second-stage gcloud through PATH.
		for index, entry := range command.Env {
			name, _, _ := strings.Cut(entry, "=")
			if strings.EqualFold(name, "PATH") {
				command.Env[index] = name + "="
			}
		}
	}
	stdout := &boundedCloudExecOutput{}
	stderr := &boundedCloudExecOutput{}
	command.Stdout = stdout
	command.Stderr = stderr
	command.WaitDelay = time.Second
	job, err := runtimeOptions.startProcess(command)
	if err != nil {
		if errors.Is(execContext.Err(), context.Canceled) {
			return nil, context.Canceled
		}
		if execContext.Err() != nil {
			return nil, errCloudExecTimeout
		}
		return nil, errCloudExec
	}
	done := make(chan error, 1)
	go func() { done <- job.Wait() }()
	select {
	case err = <-done:
	case <-execContext.Done():
		_ = job.Terminate()
		if command.Process != nil {
			_ = command.Process.Kill()
		}
		select {
		case <-done:
		case <-time.After(time.Second):
		}
		if errors.Is(execContext.Err(), context.Canceled) {
			return nil, context.Canceled
		}
		return nil, errCloudExecTimeout
	}
	if execContext.Err() != nil {
		if errors.Is(execContext.Err(), context.Canceled) {
			return nil, context.Canceled
		}
		return nil, errCloudExecTimeout
	}
	if err != nil || stdout.overflow || stderr.overflow {
		return nil, errCloudExec
	}
	credential, parseErr := parseExecCredential(stdout.buffer.Bytes())
	if parseErr != nil {
		return nil, errCloudExec
	}
	return credential, nil
}

func cloudExecEnvironment(environment []string) []string {
	result := []string{}
	seen := map[string]bool{}
	for _, entry := range environment {
		name, value, found := strings.Cut(entry, "=")
		if !found {
			continue
		}
		comparison := name
		if runtime.GOOS == "windows" {
			comparison = strings.ToUpper(name)
		}
		allowed := false
		switch comparison {
		case "PATH", "USERPROFILE", "HOME", "APPDATA", "LOCALAPPDATA", "SYSTEMROOT", "TEMP", "TMP", "GOOGLE_APPLICATION_CREDENTIALS":
			allowed = true
		default:
			allowed = strings.HasPrefix(comparison, "CLOUDSDK_") || strings.HasPrefix(comparison, "AWS_")
		}
		if !allowed || seen[comparison] {
			continue
		}
		seen[comparison] = true
		if comparison == "PATH" {
			parts := []string{}
			for _, item := range filepath.SplitList(value) {
				if filepath.IsAbs(item) {
					parts = append(parts, item)
				}
			}
			value = strings.Join(parts, string(os.PathListSeparator))
		}
		result = append(result, name+"="+value)
	}
	return result
}

func parseExecCredential(content []byte) (*cloudExecCredential, error) {
	top, err := exactJSONObject(content, map[string]bool{"apiVersion": true, "kind": true, "spec": true, "status": true})
	if err != nil {
		return nil, err
	}
	var apiVersion, kind string
	if json.Unmarshal(top["apiVersion"], &apiVersion) != nil || json.Unmarshal(top["kind"], &kind) != nil ||
		apiVersion != "client.authentication.k8s.io/v1" && apiVersion != "client.authentication.k8s.io/v1beta1" || kind != "ExecCredential" {
		return nil, errors.New("invalid exec credential")
	}
	if rawSpec, found := top["spec"]; found {
		spec, specErr := exactJSONObject(rawSpec, map[string]bool{"interactive": true})
		if specErr != nil {
			return nil, specErr
		}
		if rawInteractive, present := spec["interactive"]; present {
			var interactive bool
			if json.Unmarshal(rawInteractive, &interactive) != nil || interactive {
				return nil, errors.New("invalid exec credential interaction mode")
			}
		}
	}
	status, err := exactJSONObject(top["status"], map[string]bool{"token": true, "expirationTimestamp": true})
	if err != nil {
		return nil, err
	}
	var token, expiration string
	if json.Unmarshal(status["token"], &token) != nil || json.Unmarshal(status["expirationTimestamp"], &expiration) != nil || !validCloudExecToken(token) {
		return nil, errors.New("invalid exec credential")
	}
	expiry, err := time.Parse(time.RFC3339, expiration)
	if err != nil {
		return nil, errors.New("invalid exec credential")
	}
	return &cloudExecCredential{token: token, expiry: expiry}, nil
}

func validCloudExecToken(token string) bool {
	if token == "" || len(token) > maxCloudExecTokenBytes {
		return false
	}
	for _, character := range token {
		if character <= 0x1f || character >= 0x7f && character <= 0x9f || unicode.IsSpace(character) {
			return false
		}
	}
	return true
}

func exactJSONObject(content []byte, allowed map[string]bool) (map[string]json.RawMessage, error) {
	decoder := json.NewDecoder(bytes.NewReader(content))
	opening, err := decoder.Token()
	if err != nil || opening != json.Delim('{') {
		return nil, errors.New("invalid JSON object")
	}
	result := map[string]json.RawMessage{}
	for decoder.More() {
		keyToken, err := decoder.Token()
		key, ok := keyToken.(string)
		if err != nil || !ok || !allowed[key] || result[key] != nil {
			return nil, errors.New("invalid or duplicate JSON key")
		}
		var value json.RawMessage
		if err := decoder.Decode(&value); err != nil {
			return nil, err
		}
		result[key] = value
	}
	closing, err := decoder.Token()
	if err != nil || closing != json.Delim('}') {
		return nil, errors.New("invalid JSON object")
	}
	if _, err := decoder.Token(); !errors.Is(err, io.EOF) {
		return nil, errors.New("trailing JSON content")
	}
	return result, nil
}
