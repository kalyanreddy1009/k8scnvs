// SPDX-License-Identifier: AGPL-3.0-only
package cluster

import "encoding/json"

const (
	DefaultPageSize = 100
	MaxObjects      = 500
)

type Context struct {
	Name      string `json:"name"`
	Cluster   string `json:"cluster"`
	Namespace string `json:"namespace"`
}

type ObservedResource struct {
	ID              string          `json:"id"`
	APIVersion      string          `json:"apiVersion"`
	Kind            string          `json:"kind"`
	Name            string          `json:"name"`
	Namespace       string          `json:"namespace"`
	UID             string          `json:"uid"`
	ResourceVersion string          `json:"resourceVersion"`
	Generation      int64           `json:"generation"`
	ObservedAt      string          `json:"observedAt"`
	Source          string          `json:"source"`
	Context         string          `json:"context"`
	Raw             json.RawMessage `json:"raw"`
}

type Warning struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

type Provenance struct {
	Context               string            `json:"context"`
	ServerVersion         string            `json:"serverVersion"`
	ObservedAt            string            `json:"observedAt"`
	CollectionStartedAt   string            `json:"collectionStartedAt"`
	CollectionCompletedAt string            `json:"collectionCompletedAt"`
	ResourceVersions      map[string]string `json:"resourceVersions"`
}

type Result struct {
	Resources  []ObservedResource `json:"resources"`
	Warnings   []Warning          `json:"warnings"`
	Provenance Provenance         `json:"provenance"`
}

type Error struct {
	Code      string `json:"code"`
	Message   string `json:"message"`
	Retryable bool   `json:"retryable"`
}

func failure(code, message string) *Error {
	return &Error{Code: code, Message: message}
}

func retryableFailure(code, message string) *Error {
	return &Error{Code: code, Message: message, Retryable: true}
}
