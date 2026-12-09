// SPDX-License-Identifier: AGPL-3.0-only
package cluster

import (
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"

	"k8s.io/apimachinery/pkg/util/validation"
)

const maxAPIResponseBytes = 8 << 20

var (
	errRedirectBlocked  = errors.New("cluster redirects are disabled")
	errResponseTooLarge = errors.New("cluster response exceeds the transport size limit")
)

type readOnlyTransport struct {
	base      http.RoundTripper
	serverURL *url.URL
}

func (transport *readOnlyTransport) RoundTrip(request *http.Request) (*http.Response, error) {
	if request.Method != http.MethodGet || request.URL.Scheme != "https" || request.URL.Host != transport.serverURL.Host || request.URL.User != nil || !validClusterReadPath(transport.serverURL, request.URL) {
		return nil, errors.New("cluster request is outside the read-only destination boundary")
	}
	for name := range request.Header {
		if strings.HasPrefix(strings.ToLower(name), "impersonate-") {
			return nil, errors.New("cluster impersonation is disabled")
		}
	}
	response, err := transport.base.RoundTrip(request)
	if err != nil {
		return nil, err
	}
	if response.StatusCode >= 300 && response.StatusCode <= 399 {
		_ = response.Body.Close()
		return nil, errRedirectBlocked
	}
	response.Body = &boundedBody{body: response.Body, remaining: maxAPIResponseBytes}
	return response, nil
}

func validClusterReadPath(serverURL, requestURL *url.URL) bool {
	if requestURL.RawPath != "" {
		return false
	}
	basePath := strings.TrimSuffix(serverURL.Path, "/")
	path := requestURL.Path
	if basePath != "" {
		if !strings.HasPrefix(path, basePath+"/") {
			return false
		}
		path = strings.TrimPrefix(path, basePath)
	}
	path = strings.Trim(path, "/")
	if path == "" {
		return false
	}
	parts := strings.Split(path, "/")
	for _, part := range parts {
		if part == "" {
			return false
		}
	}
	if len(parts) == 1 {
		return parts[0] == "api" || parts[0] == "apis" || parts[0] == "version"
	}
	if len(parts) == 2 {
		return parts[0] == "api" && parts[1] == "v1"
	}
	if len(parts) == 3 && parts[0] == "apis" {
		return true
	}
	if len(parts) == 3 && parts[0] == "api" && parts[1] == "v1" {
		return allowedResourceVersion("", "v1", parts[2])
	}
	if len(parts) == 4 && parts[0] == "apis" {
		return allowedResourceVersion(parts[1], parts[2], parts[3])
	}
	if len(parts) == 5 && parts[0] == "api" && parts[1] == "v1" && parts[2] == "namespaces" {
		return len(validation.IsDNS1123Label(parts[3])) == 0 && allowedResourceVersion("", "v1", parts[4])
	}
	if len(parts) == 6 && parts[0] == "apis" && parts[3] == "namespaces" {
		return len(validation.IsDNS1123Label(parts[4])) == 0 && allowedResourceVersion(parts[1], parts[2], parts[5])
	}
	return false
}

func allowedResourceVersion(group, version, resource string) bool {
	for _, allowed := range resourceAllowlist {
		if allowed.group == group && allowed.version == version && allowed.resource == resource {
			return true
		}
	}
	return false
}

func (transport *readOnlyTransport) CloseIdleConnections() {
	if closer, ok := transport.base.(interface{ CloseIdleConnections() }); ok {
		closer.CloseIdleConnections()
	}
}

type boundedBody struct {
	body      io.ReadCloser
	remaining int64
}

func (body *boundedBody) Read(buffer []byte) (int, error) {
	if body.remaining < 0 {
		return 0, errResponseTooLarge
	}
	if int64(len(buffer)) > body.remaining+1 {
		buffer = buffer[:body.remaining+1]
	}
	read, err := body.body.Read(buffer)
	body.remaining -= int64(read)
	if body.remaining < 0 {
		return 0, errResponseTooLarge
	}
	return read, err
}

func (body *boundedBody) Close() error {
	return body.body.Close()
}
