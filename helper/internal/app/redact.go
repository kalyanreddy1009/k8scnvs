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

func redactNode(node *kyaml.RNode) error {
	if node.GetKind() == "List" || node.GetKind() == "ResourceList" {
		items, err := node.Pipe(kyaml.Lookup("items"))
		if err != nil {
			return err
		}
		if items != nil {
			if items.YNode().Kind != kyaml.SequenceNode {
				return fmt.Errorf("list items are not a sequence")
			}
			for _, item := range items.YNode().Content {
				if err := redactNode(kyaml.NewRNode(item)); err != nil {
					return err
				}
			}
		}
	}
	if node.GetKind() == "Secret" {
		for _, fieldName := range []string{"data", "stringData"} {
			field, err := node.Pipe(kyaml.Lookup(fieldName))
			if err != nil {
				return err
			}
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
	annotation, err := node.Pipe(kyaml.Lookup("metadata", "annotations", "kubectl.kubernetes.io/last-applied-configuration"))
	if err != nil {
		return err
	}
	if annotation != nil {
		if _, err := annotation.Pipe(kyaml.Set(kyaml.NewStringRNode(redactedValue))); err != nil {
			return err
		}
	}
	return nil
}
