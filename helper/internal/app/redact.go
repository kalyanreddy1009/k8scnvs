package app

import (
	"fmt"
	"regexp"
	"strings"

	"sigs.k8s.io/kustomize/kyaml/kio"
	kyaml "sigs.k8s.io/kustomize/kyaml/yaml"
)

const redactedValue = "••••••"

var helmSourcePattern = regexp.MustCompile(`(?m)^# Source: ([A-Za-z0-9._/-]+)\r?$`)

func processRenderedManifests(tool, raw string) ([]Document, *Error) {
	if len(raw) > maxRenderedBytes {
		return nil, validationError("OUTPUT_TOO_LARGE", "rendered output exceeds the total size limit")
	}
	nodes, err := (&kio.ByteReader{Reader: strings.NewReader(raw), OmitReaderAnnotations: true, DisableUnwrapping: true}).Read()
	if err != nil {
		return nil, validationError("INVALID_RENDERED_OUTPUT", "renderer produced invalid YAML")
	}
	documents := make([]Document, 0, len(nodes))
	total := 0
	for index, node := range nodes {
		if err := rejectDuplicateMappingKeys(node.YNode(), make(map[*kyaml.Node]bool)); err != nil {
			return nil, validationError("INVALID_RENDERED_OUTPUT", "rendered output contains duplicate YAML mapping keys")
		}
		if err := redactNode(node); err != nil {
			return nil, validationError("INVALID_RENDERED_OUTPUT", "rendered output could not be redacted safely")
		}
		source, err := node.String()
		if err != nil {
			return nil, validationError("INVALID_RENDERED_OUTPUT", "rendered output could not be serialized safely")
		}
		source = strings.TrimSpace(source) + "\n"
		total += len(source)
		if total > maxRenderedBytes {
			return nil, validationError("OUTPUT_TOO_LARGE", "rendered output exceeds the total size limit")
		}
		name := fmt.Sprintf("%s-%03d.yaml", tool, index+1)
		if match := helmSourcePattern.FindStringSubmatch(source); len(match) == 2 && validRelativeFile(match[1]) {
			name = match[1]
		}
		documents = append(documents, Document{FileName: name, Source: source})
	}
	return documents, nil
}

func rejectDuplicateMappingKeys(node *kyaml.Node, visited map[*kyaml.Node]bool) error {
	if node == nil || visited[node] {
		return nil
	}
	visited[node] = true
	switch node.Kind {
	case kyaml.MappingNode:
		seen := make(map[string]struct{}, len(node.Content)/2)
		for index := 0; index+1 < len(node.Content); index += 2 {
			key := node.Content[index]
			if key.Kind != kyaml.ScalarNode {
				return fmt.Errorf("complex mapping keys are not supported")
			}
			canonicalKey := strings.ToLower(key.Value)
			if _, exists := seen[canonicalKey]; exists {
				return fmt.Errorf("duplicate mapping key")
			}
			seen[canonicalKey] = struct{}{}
			if err := rejectDuplicateMappingKeys(node.Content[index+1], visited); err != nil {
				return err
			}
		}
	case kyaml.DocumentNode, kyaml.SequenceNode:
		for _, child := range node.Content {
			if err := rejectDuplicateMappingKeys(child, visited); err != nil {
				return err
			}
		}
	case kyaml.AliasNode:
		return rejectDuplicateMappingKeys(node.Alias, visited)
	}
	return nil
}

func lookupManifestField(node *kyaml.RNode, name string) *kyaml.RNode {
	if node == nil || node.YNode() == nil || node.YNode().Kind != kyaml.MappingNode {
		return nil
	}
	for index := 0; index+1 < len(node.YNode().Content); index += 2 {
		if strings.EqualFold(node.YNode().Content[index].Value, name) {
			return kyaml.NewRNode(node.YNode().Content[index+1])
		}
	}
	return nil
}

func manifestKind(node *kyaml.RNode) string {
	kind := lookupManifestField(node, "kind")
	if kind == nil {
		return ""
	}
	return kind.YNode().Value
}

func redactNode(node *kyaml.RNode) error {
	kind := manifestKind(node)
	items := lookupManifestField(node, "items")
	if items != nil {
		if items.YNode().Kind == kyaml.SequenceNode {
			for _, item := range items.YNode().Content {
				if err := redactNode(kyaml.NewRNode(item)); err != nil {
					return err
				}
			}
		} else if strings.HasSuffix(strings.ToLower(kind), "list") {
			return fmt.Errorf("typed list items are not a sequence")
		}
	}
	if strings.EqualFold(kind, "Secret") {
		for _, fieldName := range []string{"data", "stringData"} {
			field := lookupManifestField(node, fieldName)
			if field == nil {
				continue
			}
			fields, fieldsErr := field.Fields()
			if fieldsErr != nil {
				if _, err := field.Pipe(kyaml.Set(kyaml.NewStringRNode(redactedValue))); err != nil {
					return err
				}
				continue
			}
			for _, name := range fields {
				if _, err := field.Pipe(kyaml.SetField(name, kyaml.NewStringRNode(redactedValue))); err != nil {
					return err
				}
			}
		}
	}
	metadata := lookupManifestField(node, "metadata")
	if metadata == nil {
		return nil
	}
	annotations := lookupManifestField(metadata, "annotations")
	if annotations == nil {
		return nil
	}
	return annotations.VisitFields(func(field *kyaml.MapNode) error {
		name := field.Key.YNode().Value
		value := field.Value.YNode()
		redact := strings.EqualFold(name, "kubectl.kubernetes.io/last-applied-configuration") || value.Kind != kyaml.ScalarNode
		if !redact {
			redact = annotationIsManifest(value.Value) || annotationHasSecretHint(name, value.Value)
		}
		if !redact {
			return nil
		}
		_, err := field.Value.Pipe(kyaml.Set(kyaml.NewStringRNode(redactedValue)))
		return err
	})
}

func annotationIsManifest(source string) bool {
	nodes, err := (&kio.ByteReader{Reader: strings.NewReader(source), OmitReaderAnnotations: true, DisableUnwrapping: true}).Read()
	if err != nil {
		return false
	}
	for _, node := range nodes {
		if node.GetApiVersion() != "" && node.GetKind() != "" {
			return true
		}
	}
	return false
}

func annotationHasSecretHint(name, source string) bool {
	return strings.Contains(strings.ToLower(name+"\n"+source), "secret")
}
