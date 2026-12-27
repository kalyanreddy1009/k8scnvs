// SPDX-License-Identifier: AGPL-3.0-only
import { isNode, isScalar, isSeq, LineCounter } from 'yaml'
import { parseYamlDocuments } from './yamlDocuments'

import type { Document } from 'yaml'

import { matchesLabelSelector } from './relationships'

import { MAX_DOCUMENTS, MAX_FILE_BYTES, formatMiB } from './limits'

import { redactedAnnotations, safeParserMessage } from './redaction'

import { displayName, hasErrors, isCoreService, isRecord, isSelectorWorkload, resourceId, resourceScope } from './model'

import type { Diagnostic, LabelSelectorRequirement, NormalizedResource, SourceLocation } from './model'

function validatedStringRecord(
  value: unknown,
  path: string,
  resource: NormalizedResource,
  document: Document,
  diagnostics: Diagnostic[],
): Record<string, string> {
  const result = Object.create(null) as Record<string, string>
  if (value === undefined || value === null) return result
  if (!isRecord(value)) {
    diagnostics.push({
      id: `string-map-${resource.source.document}-${resource.source.item ?? 'doc'}-${path}`,
      severity: 'error',
      message: `${resource.kind} "${displayName(resource)}" ${path} must be a mapping of string values.`,
      ...resource.source,
      path,
      resourceId: resource.id,
    })
    return result
  }

  for (const [key, entry] of Object.entries(value)) {
    const entryPath = `${path}.${key}`
    if (typeof entry !== 'string') {
      diagnostics.push({
        id: `string-value-${resource.source.document}-${resource.source.item ?? 'doc'}-${entryPath}`,
        severity: 'error',
        message: `${resource.kind} "${displayName(resource)}" ${entryPath} must be a string; received ${Array.isArray(entry) ? 'an array' : typeof entry}.`,
        ...resource.source,
        path: entryPath,
        resourceId: resource.id,
      })
      continue
    }
    result[key] = entry

    if (['yes', 'no', 'on', 'off'].includes(entry.toLowerCase())) {
      const prefix = resource.source.item !== undefined ? ['items', resource.source.item] : []
      const node = document.getIn([...prefix, ...path.split('.'), key], true)
      if (isScalar(node) && node.type === 'PLAIN') {
        diagnostics.push({
          id: `yaml-11-value-${resource.source.document}-${resource.source.item ?? 'doc'}-${entryPath}`,
          severity: 'warning',
          message: `${entryPath} uses unquoted "${entry}"; YAML 1.1 parsers may read it as a boolean while YAML 1.2 keeps it as a string. Quote it for interoperability.`,
          ...resource.source,
          path: entryPath,
          resourceId: resource.id,
        })
      }
    }
  }
  return result
}

function locationAt(
  file: string,
  document: number,
  offset: number,
  lineCounter: LineCounter,
): SourceLocation {
  const position = lineCounter.linePos(offset)
  return { file, document, line: position.line, column: position.col }
}

function documentLocation(
  file: string,
  documentIndex: number,
  document: { contents?: { range?: [number, number, number] | null } | null },
  lineCounter: LineCounter,
): SourceLocation {
  return locationAt(file, documentIndex, document.contents?.range?.[0] ?? 0, lineCounter)
}

interface ResourceCandidate {
  value: unknown
  location: SourceLocation
}

function resourceCandidates(
  value: Record<string, unknown>,
  document: Document,
  documentIndex: number,
  fileName: string,
  lineCounter: LineCounter,
  diagnostics: Diagnostic[],
): ResourceCandidate[] {
  const location = documentLocation(fileName, documentIndex, document, lineCounter)
  if (typeof value.kind !== 'string' || !(value.kind === 'List' || value.kind.endsWith('List'))) {
    return [{ value, location }]
  }
  if (!Array.isArray(value.items)) {
    diagnostics.push({
      id: `list-items-${documentIndex}`,
      severity: 'error',
      message: `${value.kind} in document ${documentIndex + 1} requires an items array.`,
      ...location,
    })
    return []
  }

  const itemsNode = document.get('items', true)
  return value.items.map((item, itemIndex) => {
    const itemNode = isSeq(itemsNode) ? itemsNode.items[itemIndex] : undefined
    const offset = isNode(itemNode) ? itemNode.range?.[0] : undefined
    return {
      value: item,
      location: {
        ...locationAt(fileName, documentIndex, offset ?? document.contents?.range?.[0] ?? 0, lineCounter),
        item: itemIndex,
        path: `items[${itemIndex}]`,
      },
    }
  })
}

export function parseManifest(
  source: string,
  fileName = 'manifest.yaml',
): { valid: boolean; resources: NormalizedResource[]; diagnostics: Diagnostic[]; documentCount: number } {
  const diagnostics: Diagnostic[] = []
  const resources: NormalizedResource[] = []

  if (new TextEncoder().encode(source).byteLength > MAX_FILE_BYTES) {
    diagnostics.push({
      id: 'manifest-size-limit',
      severity: 'error',
      message: `Manifest input exceeds the ${formatMiB(MAX_FILE_BYTES)} size limit.`,
      file: fileName,
      line: 1,
      column: 1,
    })
    return { valid: false, resources, diagnostics, documentCount: 0 }
  }

  const lineCounter = new LineCounter()
  let documents: ReturnType<typeof parseYamlDocuments>
  try {
    documents = parseYamlDocuments(source, {
      version: '1.2',
      merge: true,
      lineCounter,
      prettyErrors: false,
    })
  } catch (error) {
    diagnostics.push({
      id: 'manifest-parse-failure',
      severity: 'error',
      message: `Unable to parse manifest: ${safeParserMessage(error instanceof Error ? error.message : String(error), source)}`,
      file: fileName,
      line: 1,
      column: 1,
    })
    return { valid: false, resources, diagnostics, documentCount: 0 }
  }

  if (documents.length > MAX_DOCUMENTS) {
    diagnostics.push({
      id: 'manifest-document-limit',
      severity: 'error',
      message: `Manifest contains ${documents.length} documents; the limit is ${MAX_DOCUMENTS}.`,
      file: fileName,
      line: 1,
      column: 1,
    })
    return { valid: false, resources, diagnostics, documentCount: 0 }
  }

  const resourcesById = new Map<string, NormalizedResource>()

  documents.forEach((document, documentIndex) => {
    const location = documentLocation(fileName, documentIndex, document, lineCounter)

    document.errors.forEach((error, errorIndex) => {
      const position = error.linePos?.[0] ?? lineCounter.linePos(error.pos[0])
      diagnostics.push({
        id: `yaml-error-${documentIndex}-${errorIndex}`,
        severity: 'error',
        message: `YAML syntax error in document ${documentIndex + 1}: ${safeParserMessage(error.message, source)}`,
        document: documentIndex,
        file: fileName,
        line: position.line,
        column: position.col,
      })
    })

    document.warnings.forEach((warning, warningIndex) => {
      const position = warning.linePos?.[0] ?? lineCounter.linePos(warning.pos[0])
      diagnostics.push({
        id: `yaml-warning-${documentIndex}-${warningIndex}`,
        severity: 'warning',
        message: `YAML warning in document ${documentIndex + 1}: ${safeParserMessage(warning.message, source)}`,
        document: documentIndex,
        file: fileName,
        line: position.line,
        column: position.col,
      })
    })

    if (document.errors.length > 0 || document.contents == null) return

    let value: unknown
    try {
      value = document.toJS({ maxAliasCount: 100 })
    } catch (error) {
      diagnostics.push({
        id: `yaml-value-error-${documentIndex}`,
        severity: 'error',
        message: `Unable to resolve YAML document ${documentIndex + 1}: ${safeParserMessage(error instanceof Error ? error.message : String(error), source)}`,
        ...location,
      })
      return
    }

    if (value == null) return
    if (!isRecord(value)) {
      diagnostics.push({
        id: `resource-mapping-${documentIndex}`,
        severity: 'error',
        message: `Document ${documentIndex + 1} must contain a Kubernetes resource mapping.`,
        ...location,
      })
      return
    }

    const candidates = resourceCandidates(value, document, documentIndex, fileName, lineCounter, diagnostics)
    for (const candidate of candidates) {
      const value = candidate.value
      const location = candidate.location
      if (!isRecord(value)) {
        diagnostics.push({
          id: `resource-item-mapping-${documentIndex}-${location.item ?? 0}`,
          severity: 'error',
          message: `Document ${documentIndex + 1}${location.item !== undefined ? ` item ${location.item + 1}` : ''} must contain a Kubernetes resource mapping.`,
          ...location,
        })
        continue
      }

      const diagnosticCount = diagnostics.length
      if (typeof value.apiVersion !== 'string' || value.apiVersion.trim() === '') {
      diagnostics.push({
        id: `resource-apiVersion-${documentIndex}`,
        severity: 'error',
        message: `Document ${documentIndex + 1} requires a non-empty string apiVersion.`,
        ...location,
      })
    }
    if (typeof value.kind !== 'string' || value.kind.trim() === '') {
      diagnostics.push({
        id: `resource-kind-${documentIndex}`,
        severity: 'error',
        message: `Document ${documentIndex + 1} requires a non-empty string kind.`,
        ...location,
      })
    }
    const hasName = isRecord(value.metadata) && typeof value.metadata.name === 'string' && value.metadata.name.trim() !== ''
    const hasGenerateName = isRecord(value.metadata) && typeof value.metadata.generateName === 'string' && value.metadata.generateName.trim() !== ''
    if (!hasName && !hasGenerateName) {
      diagnostics.push({
        id: `resource-name-${documentIndex}`,
        severity: 'error',
        message: `Document ${documentIndex + 1} requires metadata.name or metadata.generateName as a non-empty string.`,
        ...location,
      })
    }
    if (
      isRecord(value.metadata) &&
      value.metadata.namespace !== undefined &&
      typeof value.metadata.namespace !== 'string'
    ) {
      diagnostics.push({
        id: `resource-namespace-${documentIndex}`,
        severity: 'error',
        message: `Document ${documentIndex + 1} metadata.namespace must be a string when provided.`,
        ...location,
      })
    }
      if (diagnostics.length !== diagnosticCount) continue

    const apiVersion = value.apiVersion as string
    const kind = value.kind as string
    const metadata = value.metadata as Record<string, unknown>
    const nameIsPlaceholder = !hasName
    const name = nameIsPlaceholder ? `${metadata.generateName as string}<placeholder>` : metadata.name as string
    const scope = resourceScope(apiVersion, kind)
    const namespace = scope === 'cluster'
      ? ''
      : scope === 'unknown'
        ? typeof metadata.namespace === 'string' ? metadata.namespace : ''
        : typeof metadata.namespace === 'string' && metadata.namespace !== ''
          ? metadata.namespace
          : 'default'
    const baseId = resourceId(apiVersion, kind, namespace, name)
    const id = nameIsPlaceholder ? `${baseId}#${location.document}/${location.item ?? 0}` : baseId
    const spec = isRecord(value.spec) ? value.spec : {}

    const resource: NormalizedResource = {
      id,
      apiVersion,
      kind,
      name,
      namespace,
      scope,
      labels: {},
      annotations: {},
      spec,
      raw: value,
      source: location,
      provenance: 'declared',
      ...(nameIsPlaceholder ? { nameIsPlaceholder: true } : {}),
    }

    resource.labels = validatedStringRecord(metadata.labels, 'metadata.labels', resource, document, diagnostics)
    resource.annotations = redactedAnnotations(
      validatedStringRecord(metadata.annotations, 'metadata.annotations', resource, document, diagnostics),
    )
    if (isCoreService(resource)) {
      validatedStringRecord(resource.spec.selector, 'spec.selector', resource, document, diagnostics)
    }
    validateWorkloadConfiguration(resource, document, diagnostics)

    if (value.spec !== undefined && !isRecord(value.spec)) {
      diagnostics.push({
        id: `resource-spec-${documentIndex}`,
        severity: 'error',
        message: `${kind} "${displayName(resource)}" spec must be a mapping when provided.`,
        ...location,
        resourceId: id,
      })
    }

    const existing = resourcesById.get(id)
    if (existing) {
      diagnostics.push({
        id: `duplicate-resource-${documentIndex}`,
        severity: 'error',
        message: `Duplicate ${kind} "${displayName(resource)}"; first declared in ${existing.source.file} at line ${existing.source.line}; duplicate declared in ${resource.source.file} at line ${resource.source.line}.`,
        ...location,
        resourceId: id,
      })
      continue
    }

    resourcesById.set(id, resource)
    resources.push(resource)
    }
  })

  return { valid: !hasErrors(diagnostics), resources, diagnostics, documentCount: documents.length }
}

function validateMatchExpressions(
  value: unknown,
  resource: NormalizedResource,
  diagnostics: Diagnostic[],
): { requirements: LabelSelectorRequirement[]; valid: boolean } {
  if (value === undefined || value === null) return { requirements: [], valid: true }
  if (!Array.isArray(value)) {
    diagnostics.push({
      id: `selector-expressions-${resource.id}`,
      severity: 'error',
      message: `${resource.kind} "${displayName(resource)}" spec.selector.matchExpressions must be an array.`,
      ...resource.source,
      path: 'spec.selector.matchExpressions',
      resourceId: resource.id,
    })
    return { requirements: [], valid: false }
  }

  const requirements: LabelSelectorRequirement[] = []
  let valid = true
  for (const [index, entry] of value.entries()) {
    const path = `spec.selector.matchExpressions[${index}]`
    if (!isRecord(entry) || typeof entry.key !== 'string' || entry.key.trim() === '') {
      diagnostics.push({
        id: `selector-expression-key-${resource.id}-${index}`,
        severity: 'error',
        message: `${resource.kind} "${displayName(resource)}" ${path}.key must be a non-empty string.`,
        ...resource.source,
        path: `${path}.key`,
        resourceId: resource.id,
      })
      valid = false
      continue
    }
    if (typeof entry.operator !== 'string' || !['In', 'NotIn', 'Exists', 'DoesNotExist'].includes(entry.operator)) {
      diagnostics.push({
        id: `selector-expression-operator-${resource.id}-${index}`,
        severity: 'error',
        message: `${resource.kind} "${displayName(resource)}" ${path}.operator must be In, NotIn, Exists, or DoesNotExist.`,
        ...resource.source,
        path: `${path}.operator`,
        resourceId: resource.id,
      })
      valid = false
      continue
    }

    const operator = entry.operator as LabelSelectorRequirement['operator']
    const values = entry.values
    if (['In', 'NotIn'].includes(operator)) {
      if (!Array.isArray(values) || values.length === 0 || values.some((entry) => typeof entry !== 'string')) {
        diagnostics.push({
          id: `selector-expression-values-${resource.id}-${index}`,
          severity: 'error',
          message: `${resource.kind} "${displayName(resource)}" ${path}.values must be a non-empty string array for ${operator}.`,
          ...resource.source,
          path: `${path}.values`,
          resourceId: resource.id,
        })
        valid = false
        continue
      }
    } else if (values !== undefined && (!Array.isArray(values) || values.length > 0)) {
      diagnostics.push({
        id: `selector-expression-values-${resource.id}-${index}`,
        severity: 'error',
        message: `${resource.kind} "${displayName(resource)}" ${path}.values must be omitted or empty for ${operator}.`,
        ...resource.source,
        path: `${path}.values`,
        resourceId: resource.id,
      })
      valid = false
      continue
    }
    requirements.push({ key: entry.key, operator, ...(values !== undefined ? { values } : {}) })
  }
  return { requirements, valid }
}

function validateWorkloadConfiguration(
  resource: NormalizedResource,
  document: Document,
  diagnostics: Diagnostic[],
): void {
  if (!isSelectorWorkload(resource)) return

  const template = isRecord(resource.spec.template) ? resource.spec.template : {}
  const templateMetadata = isRecord(template.metadata) ? template.metadata : {}
  const templateLabels = validatedStringRecord(
    templateMetadata.labels,
    'spec.template.metadata.labels',
    resource,
    document,
    diagnostics,
  )

  if (!isRecord(resource.spec.selector)) {
    diagnostics.push({
      id: `workload-selector-required-${resource.id}`,
      severity: 'error',
      message: `${resource.kind} "${displayName(resource)}" requires spec.selector with matchLabels and/or matchExpressions.`,
      ...resource.source,
      path: 'spec.selector',
      resourceId: resource.id,
    })
    return
  }

  const matchLabels = validatedStringRecord(
    resource.spec.selector.matchLabels,
    'spec.selector.matchLabels',
    resource,
    document,
    diagnostics,
  )
  const { requirements, valid } = validateMatchExpressions(resource.spec.selector.matchExpressions, resource, diagnostics)
  if (Object.keys(matchLabels).length === 0 && requirements.length === 0) {
    diagnostics.push({
      id: `workload-selector-empty-${resource.id}`,
      severity: 'error',
      message: `${resource.kind} "${displayName(resource)}" requires at least one selector requirement.`,
      ...resource.source,
      path: 'spec.selector',
      resourceId: resource.id,
    })
    return
  }
  if (!valid) return

  const selector = { matchLabels, matchExpressions: requirements }
  if (!matchesLabelSelector(selector, templateLabels)) {
    diagnostics.push({
      id: `workload-selector-mismatch-${resource.id}`,
      severity: 'error',
      message: `${resource.kind} "${displayName(resource)}" selector does not match its own template labels.`,
      ...resource.source,
      path: 'spec.selector',
      resourceId: resource.id,
    })
  }
}

export function deploymentReplicas(resource: NormalizedResource, diagnostics: Diagnostic[]): number | undefined {
  const replicas = resource.spec.replicas
  if (replicas === null || replicas === undefined) return 1

  if (typeof replicas !== 'number' || !Number.isFinite(replicas) || !Number.isInteger(replicas) || replicas < 0) {
    diagnostics.push({
      id: `deployment-replicas-${resource.id}`,
      severity: 'error',
      message: `Deployment "${displayName(resource)}" spec.replicas must be a nonnegative finite integer.`,
      ...resource.source,
      resourceId: resource.id,
    })
    return undefined
  }
  return replicas
}
