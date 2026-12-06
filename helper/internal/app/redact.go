package app

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
	"unicode"

	"sigs.k8s.io/kustomize/kyaml/kio"
	kyaml "sigs.k8s.io/kustomize/kyaml/yaml"
	"sigs.k8s.io/yaml"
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
		if err := rejectDuplicateMappingKeys(node.YNode(), make(map[*kyaml.Node]bool), nil); err != nil {
			return nil, validationError("INVALID_RENDERED_OUTPUT", "rendered output contains duplicate YAML mapping keys")
		}
		rawDocument, err := node.String()
		if err != nil {
			return nil, validationError("INVALID_RENDERED_OUTPUT", "rendered output could not be serialized safely")
		}
		name := fmt.Sprintf("%s-%03d.yaml", tool, index+1)
		if match := helmSourcePattern.FindStringSubmatch(rawDocument); len(match) == 2 && validRelativeFile(match[1]) {
			name = match[1]
		}
		var sourceBytes []byte
		if usesYAMLReferences(node.YNode(), make(map[*kyaml.Node]bool)) {
			var value interface{}
			if err := yaml.Unmarshal([]byte(rawDocument), &value, func(decoder *json.Decoder) *json.Decoder { decoder.UseNumber(); return decoder }); err != nil {
				return nil, validationError("INVALID_RENDERED_OUTPUT", "rendered output could not be resolved safely")
			}
			if err := redactGeneric(value, 0); err != nil {
				return nil, validationError("INVALID_RENDERED_OUTPUT", "rendered output could not be redacted safely")
			}
			sourceBytes, err = yaml.Marshal(value)
			if err != nil {
				return nil, validationError("INVALID_RENDERED_OUTPUT", "rendered output could not be serialized safely")
			}
			if match := helmSourcePattern.FindString(rawDocument); match != "" {
				sourceBytes = append([]byte(match+"\n"), sourceBytes...)
			}
		} else {
			if err := redactNode(node); err != nil {
				return nil, validationError("INVALID_RENDERED_OUTPUT", "rendered output could not be redacted safely")
			}
			redactedDocument, err := node.String()
			if err != nil {
				return nil, validationError("INVALID_RENDERED_OUTPUT", "rendered output could not be serialized safely")
			}
			sourceBytes = []byte(redactedDocument)
		}
		source := strings.TrimSpace(string(sourceBytes)) + "\n"
		total += len(source)
		if total > maxRenderedBytes {
			return nil, validationError("OUTPUT_TOO_LARGE", "rendered output exceeds the total size limit")
		}
		documents = append(documents, Document{FileName: name, Source: source})
	}
	return documents, nil
}

func canonicalFold(value string) string {
	return strings.Map(func(r rune) rune {
		minimum := r
		for next := unicode.SimpleFold(r); next != r; next = unicode.SimpleFold(next) {
			if next < minimum {
				minimum = next
			}
		}
		return minimum
	}, value)
}

func rootManifestKey(value string) bool {
	switch canonicalFold(value) {
	case canonicalFold("apiVersion"), canonicalFold("kind"), canonicalFold("metadata"), canonicalFold("items"),
		canonicalFold("data"), canonicalFold("stringData"), canonicalFold("spec"), canonicalFold("status"), canonicalFold("type"):
		return true
	}
	return false
}

func structuralDuplicateKey(path []string, value string) bool {
	if len(path) == 0 {
		return rootManifestKey(value)
	}
	switch canonicalFold(path[len(path)-1]) {
	case canonicalFold("items"), canonicalFold("<<"):
		return rootManifestKey(value)
	case canonicalFold("metadata"):
		switch canonicalFold(value) {
		case canonicalFold("annotations"), canonicalFold("labels"), canonicalFold("name"), canonicalFold("namespace"), canonicalFold("generateName"):
			return true
		}
	}
	return false
}

func duplicateMappingKey(path []string, value string) string {
	if structuralDuplicateKey(path, value) {
		return canonicalFold(value)
	}
	return value
}

func rejectDuplicateMappingKeys(node *kyaml.Node, visited map[*kyaml.Node]bool, path []string) error {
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
			canonicalKey := duplicateMappingKey(path, key.Value)
			if _, exists := seen[canonicalKey]; exists {
				return fmt.Errorf("duplicate mapping key")
			}
			seen[canonicalKey] = struct{}{}
			nextPath := append(append([]string(nil), path...), key.Value)
			if err := rejectDuplicateMappingKeys(node.Content[index+1], visited, nextPath); err != nil {
				return err
			}
		}
	case kyaml.DocumentNode:
		for _, child := range node.Content {
			if err := rejectDuplicateMappingKeys(child, visited, nil); err != nil {
				return err
			}
		}
	case kyaml.SequenceNode:
		for _, child := range node.Content {
			if err := rejectDuplicateMappingKeys(child, visited, path); err != nil {
				return err
			}
		}
	case kyaml.AliasNode:
		return rejectDuplicateMappingKeys(node.Alias, visited, path)
	}
	return nil
}

func usesYAMLReferences(node *kyaml.Node, visited map[*kyaml.Node]bool) bool {
	if node == nil || visited[node] {
		return false
	}
	visited[node] = true
	if node.Kind == kyaml.AliasNode {
		return true
	}
	if node.Kind == kyaml.MappingNode {
		for index := 0; index+1 < len(node.Content); index += 2 {
			if node.Content[index].Value == "<<" {
				return true
			}
		}
	}
	for _, child := range node.Content {
		if usesYAMLReferences(child, visited) {
			return true
		}
	}
	return false
}

func lookupManifestField(node *kyaml.RNode, name string) *kyaml.RNode {
	return lookupManifestFieldSeen(node, name, make(map[*kyaml.Node]bool))
}

func lookupManifestFieldSeen(node *kyaml.RNode, name string, visited map[*kyaml.Node]bool) *kyaml.RNode {
	if node == nil || node.YNode() == nil || visited[node.YNode()] {
		return nil
	}
	visited[node.YNode()] = true
	current := node.YNode()
	if current.Kind == kyaml.DocumentNode || current.Kind == kyaml.SequenceNode {
		for _, child := range current.Content {
			if found := lookupManifestFieldSeen(kyaml.NewRNode(child), name, visited); found != nil {
				return found
			}
		}
		return nil
	}
	if current.Kind == kyaml.AliasNode {
		return lookupManifestFieldSeen(kyaml.NewRNode(current.Alias), name, visited)
	}
	if current.Kind != kyaml.MappingNode {
		return nil
	}
	for index := 0; index+1 < len(current.Content); index += 2 {
		if strings.EqualFold(current.Content[index].Value, name) {
			return kyaml.NewRNode(current.Content[index+1])
		}
	}
	for index := 0; index+1 < len(current.Content); index += 2 {
		if current.Content[index].Value != "<<" {
			continue
		}
		if found := lookupManifestFieldSeen(kyaml.NewRNode(current.Content[index+1]), name, visited); found != nil {
			return found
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

func genericField(mapping map[string]interface{}, name string) (interface{}, bool) {
	for key, value := range mapping {
		if strings.EqualFold(key, name) {
			return value, true
		}
	}
	return nil, false
}

func redactGeneric(value interface{}, depth int) error {
	if depth > 256 {
		return fmt.Errorf("rendered YAML nesting exceeds the redaction limit")
	}
	switch typed := value.(type) {
	case []interface{}:
		for _, item := range typed {
			if err := redactGeneric(item, depth+1); err != nil {
				return err
			}
		}
	case map[string]interface{}:
		kind, _ := genericField(typed, "kind")
		kindName, _ := kind.(string)
		if items, exists := genericField(typed, "items"); exists {
			sequence, ok := items.([]interface{})
			if !ok && strings.HasSuffix(strings.ToLower(kindName), "list") {
				return fmt.Errorf("typed list items are not a sequence")
			}
			if ok {
				for _, item := range sequence {
					if err := redactGeneric(item, depth+1); err != nil {
						return err
					}
				}
			}
		}
		if strings.EqualFold(kindName, "Secret") {
			for _, fieldName := range []string{"data", "stringData"} {
				field, exists := genericField(typed, fieldName)
				if !exists {
					continue
				}
				values, ok := field.(map[string]interface{})
				if !ok {
					for key := range typed {
						if strings.EqualFold(key, fieldName) {
							typed[key] = redactedValue
						}
					}
					continue
				}
				for key := range values {
					values[key] = redactedValue
				}
			}
		}
		if metadata, exists := genericField(typed, "metadata"); exists {
			if fields, ok := metadata.(map[string]interface{}); ok {
				if annotations, exists := genericField(fields, "annotations"); exists {
					if values, ok := annotations.(map[string]interface{}); ok {
						for name, annotation := range values {
							text, scalar := annotation.(string)
							redact := strings.EqualFold(name, "kubectl.kubernetes.io/last-applied-configuration") || !scalar
							if !redact {
								redact = annotationIsManifest(text) || annotationHasSecretHint(name, text)
							}
							if redact {
								values[name] = redactedValue
							}
						}
					}
				}
			}
		}
		for _, entry := range typed {
			if err := redactGeneric(entry, depth+1); err != nil {
				return err
			}
		}
	}
	return nil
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
