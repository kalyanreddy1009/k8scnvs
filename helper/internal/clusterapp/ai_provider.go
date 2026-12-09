// SPDX-License-Identifier: AGPL-3.0-only
package clusterapp

import (
	"bytes"
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
	"unicode"
)

const (
	openAIProductionDestination = "https://api.openai.com:443"
	ollamaProductionDestination = "http://127.0.0.1:11434"
	maxAIProviderResponseBytes  = 512 << 10
	maxAIAnswerBytes            = 64 << 10
	aiMaxRetries                = 2
)

var aiRetryBackoffs = [...]time.Duration{20 * time.Millisecond, 40 * time.Millisecond}

type aiProviderConfig struct {
	ID     string
	Model  string
	APIKey string
}

type aiService struct {
	provider aiProvider
	apiKey   string
}

type aiProvider interface {
	ID() string
	Model() string
	Destination() string
	Processing() string
	Complete(context.Context, []aiMessage) (string, *aiProviderError)
}

type aiMessage struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

type aiProviderError struct {
	code      string
	message   string
	retryable bool
}

func (err *aiProviderError) Error() string { return err.message }

type openAIProvider struct {
	config      aiProviderConfig
	destination string
	client      *http.Client
}

type ollamaProvider struct {
	config      aiProviderConfig
	destination string
	client      *http.Client
}

func newAIServiceFromEnvironment() (*aiService, error) {
	providerID := os.Getenv("K8SCNVS_AI_PROVIDER")
	model := os.Getenv("K8SCNVS_AI_MODEL")
	key := os.Getenv("K8SCNVS_AI_API_KEY")
	if providerID == "" {
		if model != "" || key != "" {
			return nil, errors.New("AI provider configuration is incomplete")
		}
		return nil, nil
	}
	config := aiProviderConfig{ID: providerID, Model: model, APIKey: key}
	destination := ""
	switch providerID {
	case "openai":
		destination = openAIProductionDestination
	case "ollama":
		destination = ollamaProductionDestination
	default:
		return nil, errors.New("AI provider configuration is invalid")
	}
	provider, err := newAIProvider(config, destination, nil)
	if err != nil {
		return nil, errors.New("AI provider configuration is invalid")
	}
	return &aiService{provider: provider, apiKey: config.APIKey}, nil
}

// newAIProvider has a destination/client seam for local httptest fixtures. Production
// callers use newAIServiceFromEnvironment, which supplies only fixed destinations.
func newAIProvider(config aiProviderConfig, destination string, client *http.Client) (aiProvider, error) {
	if !aiModelPattern.MatchString(config.Model) {
		return nil, errors.New("AI model is invalid")
	}
	if config.ID == "openai" {
		if config.APIKey == "" || len(config.APIKey) > 4096 || strings.TrimSpace(config.APIKey) == "" || strings.IndexFunc(config.APIKey, unicode.IsControl) >= 0 {
			return nil, errors.New("OpenAI credential is invalid")
		}
	} else if config.ID == "ollama" {
		if config.APIKey != "" {
			return nil, errors.New("Ollama does not accept a credential")
		}
	} else {
		return nil, errors.New("AI provider is invalid")
	}
	if err := validateAIProviderDestination(config.ID, destination); err != nil {
		return nil, err
	}
	client = safeAIHTTPClient(client)
	if config.ID == "openai" {
		return &openAIProvider{config: config, destination: destination, client: client}, nil
	}
	return &ollamaProvider{config: config, destination: destination, client: client}, nil
}

func validateAIProviderDestination(id, destination string) error {
	parsed, err := url.Parse(destination)
	if err != nil || parsed.User != nil || parsed.Host == "" || parsed.Path != "" || parsed.RawQuery != "" || parsed.ForceQuery || parsed.Fragment != "" || destination != parsed.Scheme+"://"+parsed.Host {
		return errors.New("AI destination is invalid")
	}
	production := id == "openai" && destination == openAIProductionDestination || id == "ollama" && destination == ollamaProductionDestination
	if production {
		if id == "openai" && parsed.Scheme != "https" || id == "ollama" && parsed.Scheme != "http" {
			return errors.New("AI destination scheme is invalid")
		}
		return nil
	}
	// The only non-production destinations are literal-loopback local test fixtures.
	ip := net.ParseIP(parsed.Hostname())
	port, portErr := strconv.Atoi(parsed.Port())
	if ip == nil || !ip.IsLoopback() || portErr != nil || port < 1 || port > 65535 || id == "openai" && parsed.Scheme != "https" || id == "ollama" && parsed.Scheme != "http" {
		return errors.New("AI test destination must be literal loopback")
	}
	return nil
}

func safeAIHTTPClient(configured *http.Client) *http.Client {
	var client http.Client
	if configured != nil {
		client = *configured
	}
	transport := client.Transport
	if transport == nil {
		transport = http.DefaultTransport
	}
	if httpTransport, ok := transport.(*http.Transport); ok {
		clone := httpTransport.Clone()
		clone.Proxy = nil
		if clone.TLSClientConfig == nil {
			clone.TLSClientConfig = &tls.Config{MinVersion: tls.VersionTLS12}
		} else {
			clone.TLSClientConfig = clone.TLSClientConfig.Clone()
			clone.TLSClientConfig.MinVersion = tls.VersionTLS12
		}
		clone.TLSClientConfig.InsecureSkipVerify = false
		client.Transport = clone
	} else {
		client.Transport = transport
	}
	client.Timeout = aiJobDeadline
	client.CheckRedirect = func(_ *http.Request, _ []*http.Request) error { return http.ErrUseLastResponse }
	return &client
}

func (provider *openAIProvider) ID() string          { return provider.config.ID }
func (provider *openAIProvider) Model() string       { return provider.config.Model }
func (provider *openAIProvider) Destination() string { return provider.destination }
func (provider *openAIProvider) Processing() string  { return "remote" }
func (provider *ollamaProvider) ID() string          { return provider.config.ID }
func (provider *ollamaProvider) Model() string       { return provider.config.Model }
func (provider *ollamaProvider) Destination() string { return provider.destination }
func (provider *ollamaProvider) Processing() string  { return "local" }

func (provider *openAIProvider) Complete(ctx context.Context, messages []aiMessage) (string, *aiProviderError) {
	payload, err := json.Marshal(struct {
		Model     string      `json:"model"`
		Messages  []aiMessage `json:"messages"`
		Stream    bool        `json:"stream"`
		MaxTokens int         `json:"max_tokens"`
	}{Model: provider.config.Model, Messages: messages, Stream: false, MaxTokens: 512})
	if err != nil {
		return "", invalidAIProviderResponse()
	}
	return completeAIProvider(ctx, provider.client, provider.destination+"/v1/chat/completions", provider.config.APIKey, payload, parseOpenAIResponse)
}

func (provider *ollamaProvider) Complete(ctx context.Context, messages []aiMessage) (string, *aiProviderError) {
	request := struct {
		Model    string      `json:"model"`
		Messages []aiMessage `json:"messages"`
		Stream   bool        `json:"stream"`
		Options  struct {
			NumPredict int `json:"num_predict"`
		} `json:"options"`
	}{Model: provider.config.Model, Messages: messages, Stream: false}
	request.Options.NumPredict = 512
	payload, err := json.Marshal(request)
	if err != nil {
		return "", invalidAIProviderResponse()
	}
	return completeAIProvider(ctx, provider.client, provider.destination+"/api/chat", "", payload, parseOllamaResponse)
}

func completeAIProvider(ctx context.Context, client *http.Client, endpoint, key string, payload []byte, parse func([]byte) (string, bool)) (string, *aiProviderError) {
	for attempt := 0; attempt <= aiMaxRetries; attempt++ {
		request, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(payload))
		if err != nil {
			return "", unavailableAIProvider()
		}
		request.Header.Set("Content-Type", "application/json")
		if key != "" {
			request.Header.Set("Authorization", "Bearer "+key)
		}
		response, err := client.Do(request)
		if err != nil {
			if ctx.Err() != nil {
				return "", contextAIError(ctx)
			}
			if attempt < aiMaxRetries && waitAIRetry(ctx, attempt) {
				continue
			}
			if ctx.Err() != nil {
				return "", contextAIError(ctx)
			}
			return "", unavailableAIProvider()
		}
		body, readErr := io.ReadAll(io.LimitReader(response.Body, maxAIProviderResponseBytes+1))
		_ = response.Body.Close()
		transient := response.StatusCode == http.StatusTooManyRequests || response.StatusCode >= 500 && response.StatusCode <= 599
		if readErr != nil {
			if ctx.Err() != nil {
				return "", contextAIError(ctx)
			}
			if response.StatusCode == http.StatusUnauthorized || response.StatusCode == http.StatusForbidden {
				return "", &aiProviderError{code: "AI_UNAUTHORIZED", message: "AI provider rejected authentication"}
			}
			if response.StatusCode >= 300 && response.StatusCode < 500 && !transient {
				return "", &aiProviderError{code: "AI_PROVIDER_REJECTED", message: "AI provider rejected the completion request"}
			}
			if attempt < aiMaxRetries && waitAIRetry(ctx, attempt) {
				continue
			}
			return "", unavailableAIProvider()
		}
		if response.StatusCode == http.StatusUnauthorized || response.StatusCode == http.StatusForbidden {
			return "", &aiProviderError{code: "AI_UNAUTHORIZED", message: "AI provider rejected authentication"}
		}
		if transient {
			if attempt < aiMaxRetries && waitAIRetry(ctx, attempt) {
				continue
			}
			if ctx.Err() != nil {
				return "", contextAIError(ctx)
			}
			return "", unavailableAIProvider()
		}
		if response.StatusCode != http.StatusOK {
			return "", &aiProviderError{code: "AI_PROVIDER_REJECTED", message: "AI provider rejected the completion request"}
		}
		if len(body) > maxAIProviderResponseBytes {
			return "", &aiProviderError{code: "AI_RESPONSE_LIMIT", message: "AI provider response exceeds a safe limit"}
		}
		answer, ok := parse(body)
		if !ok {
			return "", invalidAIProviderResponse()
		}
		if len(answer) > maxAIAnswerBytes {
			return "", &aiProviderError{code: "AI_RESPONSE_LIMIT", message: "AI provider answer exceeds a safe limit"}
		}
		if key != "" && strings.Contains(answer, key) {
			return "", invalidAIProviderResponse()
		}
		return answer, nil
	}
	return "", unavailableAIProvider()
}

func waitAIRetry(ctx context.Context, attempt int) bool {
	timer := time.NewTimer(aiRetryBackoffs[attempt])
	defer timer.Stop()
	select {
	case <-timer.C:
		return true
	case <-ctx.Done():
		return false
	}
}

func parseOpenAIResponse(body []byte) (string, bool) {
	var response struct {
		Choices []struct {
			Message struct {
				Role    string  `json:"role"`
				Content *string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if !decodeAIProviderResponse(body, &response) || len(response.Choices) != 1 || response.Choices[0].Message.Role != "assistant" || response.Choices[0].Message.Content == nil {
		return "", false
	}
	answer := *response.Choices[0].Message.Content
	return answer, strings.TrimSpace(answer) != ""
}

func parseOllamaResponse(body []byte) (string, bool) {
	var response struct {
		Message struct {
			Role    string  `json:"role"`
			Content *string `json:"content"`
		} `json:"message"`
		Done *bool `json:"done"`
	}
	if !decodeAIProviderResponse(body, &response) || response.Done == nil || !*response.Done || response.Message.Role != "assistant" || response.Message.Content == nil {
		return "", false
	}
	answer := *response.Message.Content
	return answer, strings.TrimSpace(answer) != ""
}

func decodeAIProviderResponse(body []byte, destination any) bool {
	decoder := json.NewDecoder(bytes.NewReader(body))
	if err := decoder.Decode(destination); err != nil {
		return false
	}
	var trailing any
	return errors.Is(decoder.Decode(&trailing), io.EOF)
}

func unavailableAIProvider() *aiProviderError {
	return &aiProviderError{code: "AI_UNAVAILABLE", message: "AI provider is unavailable", retryable: true}
}

func invalidAIProviderResponse() *aiProviderError {
	return &aiProviderError{code: "AI_INVALID_RESPONSE", message: "AI provider returned an invalid response"}
}

func contextAIError(ctx context.Context) *aiProviderError {
	if errors.Is(ctx.Err(), context.DeadlineExceeded) {
		return &aiProviderError{code: "DEADLINE_EXCEEDED", message: "AI completion exceeded the 30 second deadline", retryable: true}
	}
	return &aiProviderError{code: "DISCONNECTED", message: "AI completion was cancelled", retryable: true}
}
