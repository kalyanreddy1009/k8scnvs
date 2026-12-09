// SPDX-License-Identifier: AGPL-3.0-only
package clusterapp

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"regexp"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"golang.org/x/text/unicode/norm"
	"k8s.io/apimachinery/pkg/util/validation"
	k8syaml "k8s.io/apimachinery/pkg/util/yaml"
	"k8scnvs.local/helper/internal/cluster"
)

const (
	maxAIContextBytes    = 64 << 10
	maxAIResources       = 8
	maxAITelemetry       = 8
	maxAITelemetryPoints = 3
	maxAIManifestDepth   = 12
	maxAIManifestItems   = 512
	maxAIContainerItems  = 128
	maxAIStringBytes     = 4096
	maxAILabelItems      = 64
	maxAIDriftPaths      = 128
	maxAIQuestionBytes   = 2048
)

var (
	aiModelPattern         = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$`)
	aiVersionPattern       = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9.-]{0,63}$`)
	aiKindPattern          = regexp.MustCompile(`^[A-Z][A-Za-z0-9]{0,127}$`)
	aiSensitiveAssignment  = regexp.MustCompile(`(?i)(password|passwd|secret|token|authorization|credentials?|kubeconfig|api[-_. ]?key|client[-_. ]?(cert|certificate|key)|private[-_. ]?key)[-_.a-z0-9]*\s*[:=]\s*[^\s,;}]+`)
	aiBearerValue          = regexp.MustCompile(`(?i)\bBearer\s+[A-Za-z0-9._~+/=-]{8,}`)
	aiPEMValue             = regexp.MustCompile(`(?i)-----BEGIN (?:[A-Z ]+)?(?:PRIVATE KEY|CERTIFICATE)-----`)
	aiAPIVersionHint       = regexp.MustCompile(`(?i)["']?apiversion["']?\s*:`)
	aiKindHint             = regexp.MustCompile(`(?i)["']?kind["']?\s*:`)
	aiUnicodeEscape        = regexp.MustCompile(`\\u\{[0-9a-fA-F]{1,6}\}|\\u[0-9a-fA-F]{4}|\\U[0-9a-fA-F]{8}`)
	aiUnicodeSurrogatePair = regexp.MustCompile(`\\u[dD][89aAbB][0-9a-fA-F]{2}\\u[dD][cCdDeEfF][0-9a-fA-F]{2}`)
)

type aiCompleteRequest struct {
	Version   *int       `json:"version"`
	JobID     *string    `json:"jobId"`
	Operation *string    `json:"operation"`
	Question  *string    `json:"question"`
	Consent   *bool      `json:"consent"`
	Context   *aiContext `json:"context"`
}

type aiContext struct {
	Resources *[]aiResource  `json:"resources"`
	Telemetry *[]aiTelemetry `json:"telemetry"`
}

type aiResource struct {
	ID          *string           `json:"id"`
	APIVersion  *string           `json:"apiVersion"`
	Kind        *string           `json:"kind"`
	Name        *string           `json:"name"`
	Namespace   *string           `json:"namespace"`
	Labels      map[string]string `json:"labels,omitempty"`
	Desired     json.RawMessage   `json:"desired,omitempty"`
	Observed    json.RawMessage   `json:"observed,omitempty"`
	Observation *aiObservation    `json:"observation,omitempty"`
	Drift       *aiDrift          `json:"drift,omitempty"`
}

type aiObservation struct {
	UID             *string `json:"uid"`
	ResourceVersion *string `json:"resourceVersion"`
	Generation      *int64  `json:"generation"`
	ObservedAt      *string `json:"observedAt"`
}

type aiDrift struct {
	Status       *string   `json:"status"`
	ChangedPaths *[]string `json:"changedPaths"`
	UnknownPaths *[]string `json:"unknownPaths"`
}

type aiTelemetry struct {
	Provider *string            `json:"provider"`
	Metric   *string            `json:"metric"`
	Labels   *map[string]string `json:"labels"`
	Points   *[]aiPoint         `json:"points"`
}

type aiPoint struct {
	Timestamp *string `json:"timestamp"`
	Value     *string `json:"value"`
}

type aiManifest struct {
	APIVersion *string             `json:"apiVersion"`
	Kind       *string             `json:"kind"`
	Metadata   *aiManifestMetadata `json:"metadata"`
	Spec       json.RawMessage     `json:"spec,omitempty"`
	Data       json.RawMessage     `json:"data,omitempty"`
}

type aiManifestMetadata struct {
	Name      *string           `json:"name"`
	Namespace *string           `json:"namespace"`
	Labels    map[string]string `json:"labels,omitempty"`
}

func decodeAIRequest(body []byte, destination *aiCompleteRequest) *cluster.Error {
	if !utf8.Valid(body) {
		return invalidAIRequest()
	}
	if err := inspectAIJSON(body); err != nil {
		return invalidAIRequest()
	}
	if decodeStrictJSON(body, destination) != nil {
		return invalidAIRequest()
	}
	return nil
}

// inspectAIJSON rejects ambiguous duplicate keys and null DTO values before typed decoding.
func inspectAIJSON(body []byte) error {
	decoder := json.NewDecoder(bytes.NewReader(body))
	decoder.UseNumber()
	if err := inspectAIJSONValue(decoder, 0); err != nil {
		return err
	}
	if _, err := decoder.Token(); !errors.Is(err, io.EOF) {
		return errors.New("trailing JSON")
	}
	return nil
}

func inspectAIJSONValue(decoder *json.Decoder, depth int) error {
	if depth > 64 {
		return errors.New("JSON is too deep")
	}
	token, err := decoder.Token()
	if err != nil {
		return err
	}
	if token == nil {
		return errors.New("null is not supported")
	}
	delim, compound := token.(json.Delim)
	if !compound {
		return nil
	}
	switch delim {
	case '{':
		seen := map[string]struct{}{}
		for decoder.More() {
			keyToken, err := decoder.Token()
			if err != nil {
				return err
			}
			key, ok := keyToken.(string)
			if !ok {
				return errors.New("object key is invalid")
			}
			if _, exists := seen[key]; exists {
				return errors.New("duplicate object key")
			}
			seen[key] = struct{}{}
			if err := inspectAIJSONValue(decoder, depth+1); err != nil {
				return err
			}
		}
	case '[':
		for decoder.More() {
			if err := inspectAIJSONValue(decoder, depth+1); err != nil {
				return err
			}
		}
	default:
		return errors.New("unexpected JSON delimiter")
	}
	_, err = decoder.Token()
	return err
}

func validateAIComplete(payload *aiCompleteRequest) *cluster.Error {
	if payload == nil || payload.Version == nil || *payload.Version != 1 || payload.JobID == nil || !jobIDPattern.MatchString(*payload.JobID) ||
		payload.Operation == nil || *payload.Operation != "ai.complete" || payload.Question == nil || payload.Consent == nil || !*payload.Consent || payload.Context == nil {
		return invalidAIRequest()
	}
	question := *payload.Question
	if strings.TrimSpace(question) == "" || len(question) > maxAIQuestionBytes || sensitiveAIValue(question) {
		return invalidAIRequest()
	}
	context := payload.Context
	if context.Resources == nil || len(*context.Resources) > maxAIResources || context.Telemetry == nil || len(*context.Telemetry) > maxAITelemetry {
		return invalidAIRequest()
	}
	seenIDs := make(map[string]struct{}, len(*context.Resources))
	for index := range *context.Resources {
		resource := &(*context.Resources)[index]
		if err := validateAIResource(resource); err != nil {
			return err
		}
		if _, exists := seenIDs[*resource.ID]; exists {
			return invalidAIRequest()
		}
		seenIDs[*resource.ID] = struct{}{}
	}
	for index := range *context.Telemetry {
		if err := validateAITelemetry(&(*context.Telemetry)[index]); err != nil {
			return err
		}
	}
	canonical, err := json.Marshal(context)
	if err != nil || len(canonical) > maxAIContextBytes {
		return invalidAIRequest()
	}
	return nil
}

func validateAIResource(resource *aiResource) *cluster.Error {
	if resource == nil || resource.ID == nil || resource.APIVersion == nil || resource.Kind == nil || resource.Name == nil || resource.Namespace == nil || len(resource.Observed) != 0 && resource.Observation == nil {
		return invalidAIRequest()
	}
	if *resource.Kind == "Secret" || *resource.Kind == "SecretList" {
		return invalidAIRequest()
	}
	canonicalID, ok := canonicalAIResourceID(*resource.APIVersion, *resource.Kind, *resource.Name, *resource.Namespace)
	if !ok || *resource.ID != canonicalID || len(*resource.ID) > 1024 || sensitiveAIValue(*resource.ID) {
		return invalidAIRequest()
	}
	if err := validateAILabels(resource.Labels, false); err != nil {
		return err
	}
	if len(resource.Desired) != 0 {
		canonical, err := canonicalAIManifest(resource.Desired, resource)
		if err != nil {
			return err
		}
		resource.Desired = canonical
	}
	if len(resource.Observed) != 0 {
		canonical, err := canonicalAIManifest(resource.Observed, resource)
		if err != nil {
			return err
		}
		resource.Observed = canonical
	}
	if resource.Observation != nil {
		observation := resource.Observation
		if observation.UID == nil || observation.ResourceVersion == nil || observation.Generation == nil || observation.ObservedAt == nil || *observation.Generation < 0 ||
			!validAIField(*observation.UID, 256, false) || !validAIField(*observation.ResourceVersion, 256, false) || !validAIField(*observation.ObservedAt, 128, false) ||
			sensitiveAIValue(*observation.UID) || sensitiveAIValue(*observation.ResourceVersion) || sensitiveAIValue(*observation.ObservedAt) {
			return invalidAIRequest()
		}
	}
	if resource.Drift != nil {
		drift := resource.Drift
		if drift.Status == nil || !validAIField(*drift.Status, 64, false) || sensitiveAIValue(*drift.Status) || !validAIDriftPaths(drift.ChangedPaths) || !validAIDriftPaths(drift.UnknownPaths) {
			return invalidAIRequest()
		}
	}
	return nil
}

func canonicalAIResourceID(apiVersion, kind, name, namespace string) (string, bool) {
	parts := strings.Split(apiVersion, "/")
	group := "core"
	version := ""
	switch len(parts) {
	case 1:
		version = parts[0]
	case 2:
		group, version = parts[0], parts[1]
		if group == "core" {
			return "", false
		}
		if len(validation.IsDNS1123Subdomain(group)) != 0 {
			return "", false
		}
	default:
		return "", false
	}
	if !aiVersionPattern.MatchString(version) || !aiKindPattern.MatchString(kind) || len(validation.IsDNS1123Subdomain(name)) != 0 ||
		!validAIField(namespace, 63, true) || namespace != "" && len(validation.IsDNS1123Label(namespace)) != 0 {
		return "", false
	}
	idNamespace := namespace
	if idNamespace == "" {
		idNamespace = "<cluster>"
	}
	return group + "/" + kind + "/" + idNamespace + "/" + name, true
}

func canonicalAIManifest(raw json.RawMessage, resource *aiResource) (json.RawMessage, *cluster.Error) {
	if len(raw) == 0 || bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
		return nil, invalidAIRequest()
	}
	var generic any
	if err := decodeAIAny(raw, &generic); err != nil {
		return nil, invalidAIRequest()
	}
	if err := inspectAIManifestValue(generic, 0, new(int)); err != nil {
		return nil, invalidAIRequest()
	}
	var manifest aiManifest
	if decodeStrictJSON(raw, &manifest) != nil || manifest.APIVersion == nil || manifest.Kind == nil || manifest.Metadata == nil ||
		manifest.Metadata.Name == nil || manifest.Metadata.Namespace == nil ||
		*manifest.APIVersion != *resource.APIVersion || *manifest.Kind != *resource.Kind || *manifest.Metadata.Name != *resource.Name || *manifest.Metadata.Namespace != *resource.Namespace {
		return nil, invalidAIRequest()
	}
	if err := validateAILabels(manifest.Metadata.Labels, false); err != nil {
		return nil, err
	}
	if len(manifest.Spec) != 0 {
		canonical, ok := canonicalAIObject(manifest.Spec, false)
		if !ok {
			return nil, invalidAIRequest()
		}
		manifest.Spec = canonical
	}
	if len(manifest.Data) != 0 {
		if *resource.Kind != "ConfigMap" {
			return nil, invalidAIRequest()
		}
		canonical, ok := canonicalAIObject(manifest.Data, true)
		if !ok {
			return nil, invalidAIRequest()
		}
		manifest.Data = canonical
	}
	canonical, err := json.Marshal(manifest)
	if err != nil {
		return nil, invalidAIRequest()
	}
	return canonical, nil
}

func canonicalAIObject(raw json.RawMessage, stringValues bool) (json.RawMessage, bool) {
	var value any
	if err := decodeAIAny(raw, &value); err != nil {
		return nil, false
	}
	object, ok := value.(map[string]any)
	if !ok {
		return nil, false
	}
	if stringValues {
		for _, item := range object {
			if _, ok := item.(string); !ok {
				return nil, false
			}
		}
	}
	canonical, err := json.Marshal(value)
	return canonical, err == nil
}

func decodeAIAny(raw []byte, destination *any) error {
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	if err := decoder.Decode(destination); err != nil {
		return err
	}
	var trailing any
	if err := decoder.Decode(&trailing); !errors.Is(err, io.EOF) {
		return errors.New("trailing JSON")
	}
	return nil
}

func inspectAIManifestValue(value any, depth int, items *int) error {
	if depth > maxAIManifestDepth {
		return errors.New("manifest depth exceeds limit")
	}
	*items++
	if *items > maxAIManifestItems {
		return errors.New("manifest item count exceeds limit")
	}
	switch typed := value.(type) {
	case map[string]any:
		if len(typed) > maxAIContainerItems {
			return errors.New("manifest object exceeds limit")
		}
		for key, item := range typed {
			normalizedKey := normalizedAISecurityKey(key)
			if len(key) > 256 || sensitiveAIKey(key) || normalizedKey == "managedfields" || normalizedKey == "annotations" || normalizedKey == "status" {
				return errors.New("manifest key is not allowed")
			}
			if err := inspectAIManifestValue(item, depth+1, items); err != nil {
				return err
			}
		}
	case []any:
		if len(typed) > maxAIContainerItems {
			return errors.New("manifest array exceeds limit")
		}
		for _, item := range typed {
			if err := inspectAIManifestValue(item, depth+1, items); err != nil {
				return err
			}
		}
	case string:
		if len(typed) > maxAIStringBytes || sensitiveAIValue(typed) {
			return errors.New("manifest string is not allowed")
		}
	case nil:
		return errors.New("null manifest value is not allowed")
	}
	return nil
}

func validateAITelemetry(series *aiTelemetry) *cluster.Error {
	if series == nil || series.Provider == nil || series.Metric == nil || series.Labels == nil || series.Points == nil ||
		(*series.Provider != "prometheus" && *series.Provider != "opentelemetry") || !validAIField(*series.Metric, 512, true) || sensitiveAIValue(*series.Metric) ||
		len(*series.Points) > maxAITelemetryPoints {
		return invalidAIRequest()
	}
	if err := validateAILabels(*series.Labels, true); err != nil {
		return err
	}
	for _, point := range *series.Points {
		if point.Timestamp == nil || point.Value == nil || !validAIField(*point.Timestamp, 128, false) || len(*point.Value) > maxAIStringBytes || sensitiveAIValue(*point.Timestamp) || sensitiveAIValue(*point.Value) {
			return invalidAIRequest()
		}
	}
	return nil
}

func validateAILabels(labels map[string]string, required bool) *cluster.Error {
	if required && labels == nil || len(labels) > maxAILabelItems {
		return invalidAIRequest()
	}
	for key, value := range labels {
		if !validAIField(key, 256, false) || len(value) > maxAIStringBytes || sensitiveAIKey(key) || sensitiveAIValue(key) || sensitiveAIValue(value) {
			return invalidAIRequest()
		}
	}
	return nil
}

func validAIDriftPaths(paths *[]string) bool {
	if paths == nil || len(*paths) > maxAIDriftPaths {
		return false
	}
	for _, path := range *paths {
		if !validAIField(path, 1024, false) || sensitiveAIValue(path) {
			return false
		}
	}
	return true
}

func validAIField(value string, maximum int, empty bool) bool {
	return (empty || value != "") && len(value) <= maximum && utf8.ValidString(value) && strings.IndexFunc(value, unicode.IsControl) < 0
}

func foldAISecurityUnicode(value string) string {
	return strings.Map(func(r rune) rune {
		if unicode.Is(unicode.Cf, r) {
			return -1
		}
		return r
	}, norm.NFKC.String(value))
}

func normalizedAISecurityValue(value string) string {
	return strings.ToLower(foldAISecurityUnicode(value))
}

func normalizedAISecurityKey(key string) string {
	return strings.Map(func(r rune) rune {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			return r
		}
		return -1
	}, normalizedAISecurityValue(key))
}

func sensitiveAIKey(key string) bool {
	normalized := normalizedAISecurityKey(key)
	for _, token := range []string{"password", "passwd", "secret", "token", "authorization", "credential", "kubeconfig", "apikey", "privatekey", "clientkey", "clientcert", "currentcontext", "certificateauthoritydata"} {
		if strings.Contains(normalized, token) {
			return true
		}
	}
	return false
}

func decodeAIUnicodeEscapes(value string) string {
	combined := aiUnicodeSurrogatePair.ReplaceAllStringFunc(value, func(pair string) string {
		high, highErr := strconv.ParseUint(pair[2:6], 16, 16)
		low, lowErr := strconv.ParseUint(pair[8:12], 16, 16)
		if highErr != nil || lowErr != nil {
			return "\ufffd"
		}
		point := 0x10000 + (high-0xd800)<<10 + low - 0xdc00
		return string(rune(point))
	})
	return aiUnicodeEscape.ReplaceAllStringFunc(combined, func(escape string) string {
		hex := escape[2:]
		if strings.HasPrefix(hex, "{") {
			hex = strings.TrimSuffix(strings.TrimPrefix(hex, "{"), "}")
		}
		point, err := strconv.ParseUint(hex, 16, 32)
		if err != nil || point > utf8.MaxRune || point >= 0xd800 && point <= 0xdfff {
			return "\ufffd"
		}
		return string(rune(point))
	})
}

func hasAIManifestHint(value string) bool {
	normalized := normalizedAISecurityValue(value)
	return aiAPIVersionHint.MatchString(normalized) && aiKindHint.MatchString(normalized)
}

func containsAIManifest(value any, depth int) bool {
	if depth > 64 {
		return true
	}
	switch typed := value.(type) {
	case map[string]any:
		hasAPIVersion := false
		hasKind := false
		for key, item := range typed {
			switch normalizedAISecurityKey(key) {
			case "apiversion":
				if _, ok := item.(string); ok {
					hasAPIVersion = true
				}
			case "kind":
				if _, ok := item.(string); ok {
					hasKind = true
				}
			}
			if containsAIManifest(item, depth+1) {
				return true
			}
		}
		return hasAPIVersion && hasKind
	case []any:
		for _, item := range typed {
			if containsAIManifest(item, depth+1) {
				return true
			}
		}
	}
	return false
}

func parseAIManifestCandidate(value string) bool {
	decoder := k8syaml.NewYAMLOrJSONDecoder(strings.NewReader(value), 4096)
	for documents := 0; ; documents++ {
		if documents >= 16 {
			return hasAIManifestHint(value)
		}
		var raw json.RawMessage
		err := decoder.Decode(&raw)
		if errors.Is(err, io.EOF) {
			return false
		}
		if err != nil || inspectAIJSON(raw) != nil {
			return hasAIManifestHint(value)
		}
		var decoded any
		if decodeAIAny(raw, &decoded) != nil {
			return hasAIManifestHint(value)
		}
		if containsAIManifest(decoded, 0) {
			return true
		}
	}
}

func manifestBearingAIValue(value string) bool {
	if strings.TrimSpace(value) == "" {
		return false
	}
	decoded := decodeAIUnicodeEscapes(value)
	folded := foldAISecurityUnicode(decoded)
	for _, candidate := range []string{value, decoded, folded} {
		if parseAIManifestCandidate(candidate) {
			return true
		}
	}
	return false
}

func sensitiveAIValue(value string) bool {
	normalized := strings.NewReplacer("\"", "", "'", "").Replace(normalizedAISecurityValue(value))
	return aiSensitiveAssignment.MatchString(normalized) || aiBearerValue.MatchString(normalized) || aiPEMValue.MatchString(normalized) ||
		strings.Contains(normalized, "client-certificate-data") || strings.Contains(normalized, "client-key-data") ||
		strings.Contains(normalized, "current-context:") && strings.Contains(normalized, "clusters:") && strings.Contains(normalized, "users:") ||
		manifestBearingAIValue(value)
}

func invalidAIRequest() *cluster.Error {
	return failure("INVALID_REQUEST", "AI request or context is invalid or exceeds a safe limit")
}
