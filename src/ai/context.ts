// SPDX-License-Identifier: AGPL-3.0-only
import { parseYamlDocuments } from '../core/yamlDocuments'
import { ClusterError } from '../cluster/types'
import { isRecord, resourceScope } from '../core/model'
import { redactResource } from '../core/redaction'
import type { ResourceNode } from '../core/model'
import type { DriftEntry, DriftStatus } from '../observed/drift'
import type { TelemetryQueryResult, TelemetrySeries } from '../telemetry/types'
import type {
  AIContext,
  AIObservation,
  AIResourceContext,
  AIResourcePayload,
  AITelemetryContext,
} from './types'

const MAX_RESOURCES = 8
const MAX_TELEMETRY = 8
const MAX_POINTS = 3
const MAX_CONTEXT_BYTES = 64 * 1024
const KEY_ENCODER = new TextEncoder()
const TELEMETRY_LABELS = new Set([
  'source', 'destination', 'namespace', 'service', 'code', 'status', 'method', 'le', 'quantile',
])
const DRIFT_STATUSES = new Set<DriftStatus>([
  'matching', 'modified', 'desired-only', 'observed-only', 'stale', 'unknown',
])
const SENSITIVE_KEY = /secret|password|passwd|token|credential|authorization|kubeconfig|apikey|stringdata|client(?:crt|cert|certificate|key)|tls(?:crt|key)|privatekey|lastappliedconfiguration/i
const SENSITIVE_VALUE = /secret|password|passwd|token|credential|authorization|kubeconfig|api[\s_-]?key|client[\s_-]?(?:cert|certificate|key)|private[\s_-]?key/i
const PEM_VALUE = /-----BEGIN (?:[A-Z ]*PRIVATE KEY|CERTIFICATE)-----/i
const API_VERSION_HINT = /["']?apiversion["']?\s*:/i
const KIND_HINT = /["']?kind["']?\s*:/i
const FORMAT_CHARACTERS = /[\p{Cf}\u200B\u2060\uFEFF]/gu
const FORBIDDEN_PAYLOAD_KEYS = new Set(['status', 'annotations', 'managedfields'])

function invalidRequest(): ClusterError {
  return new ClusterError(
    'AI_INVALID_REQUEST',
    'The AI request is invalid or contains sensitive data.',
    false,
  )
}

function onlyFields(value: Record<string, unknown>, fields: readonly string[]): boolean {
  return Object.keys(value).every((key) => fields.includes(key))
}

function requiredString(value: unknown, empty = false): string {
  if (typeof value !== 'string' || (!empty && value.length === 0)) throw invalidRequest()
  return value
}

function stringMap(value: unknown): Record<string, string> {
  if (!isRecord(value)) throw invalidRequest()
  const entries = Object.entries(value).map(([key, entry]) => [key, requiredString(entry, true)] as const)
  return Object.fromEntries(entries)
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) throw invalidRequest()
  return value.map((entry) => requiredString(entry, true))
}

function containsManifest(value: unknown, depth = 0): boolean {
  if (depth > 100) return true
  if (Array.isArray(value)) return value.some((entry) => containsManifest(entry, depth + 1))
  if (!isRecord(value)) return false
  if (typeof value.apiVersion === 'string' && typeof value.kind === 'string') return true
  return Object.values(value).some((entry) => containsManifest(entry, depth + 1))
}

function wellFormedUTF16(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1)
      if (next < 0xdc00 || next > 0xdfff || Number.isNaN(next)) return false
      index += 1
    } else if (code >= 0xdc00 && code <= 0xdfff) return false
  }
  return true
}

function foldUnicode(value: string): string {
  return value.normalize('NFKC').replace(FORMAT_CHARACTERS, '')
}

function securityText(value: string): string {
  return foldUnicode(value).toLowerCase()
}

function securityKey(value: string): string {
  return securityText(value).replace(/[^a-z0-9]/g, '')
}

function decodeUnicodeEscapes(value: string): string {
  const codePoint = (hex: string): string => {
    const point = Number.parseInt(hex, 16)
    return point <= 0x10ffff ? String.fromCodePoint(point) : '\ufffd'
  }
  return value
    .replace(/\\u\{([0-9a-f]{1,6})\}/gi, (_match, hex: string) => codePoint(hex))
    .replace(/\\u([0-9a-f]{4})/gi, (_match, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))
    .replace(/\\U([0-9a-f]{8})/gi, (_match, hex: string) => codePoint(hex))
}

function hasManifestHint(value: string): boolean {
  const candidate = securityText(decodeUnicodeEscapes(value))
  return API_VERSION_HINT.test(candidate) && KIND_HINT.test(candidate)
}

function parseManifestCandidate(value: string): boolean {
  try {
    const documents = parseYamlDocuments(value, { prettyErrors: false })
    if (documents.some((document) => document.errors.length > 0)) return hasManifestHint(value)
    return documents.some((document) => containsManifest(document.toJS({ maxAliasCount: 20 })))
  } catch {
    return hasManifestHint(value)
  }
}

function isManifestBearing(value: string): boolean {
  if (value.trim() === '') return false
  if (parseManifestCandidate(value)) return true
  const decoded = decodeUnicodeEscapes(value)
  if (decoded !== value && parseManifestCandidate(decoded)) return true
  const folded = foldUnicode(decoded)
  return folded !== value && parseManifestCandidate(folded)
}

function assertSafeJson(value: unknown, seen = new WeakSet<object>(), depth = 0): void {
  if (depth > 100) throw invalidRequest()
  if (typeof value === 'string') {
    if (!wellFormedUTF16(value)) throw invalidRequest()
    const normalized = securityText(value)
    if (SENSITIVE_VALUE.test(normalized) || PEM_VALUE.test(normalized) || isManifestBearing(value)) {
      throw invalidRequest()
    }
    return
  }
  if (value === null || typeof value === 'boolean') return
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw invalidRequest()
    return
  }
  if (typeof value !== 'object' || seen.has(value)) throw invalidRequest()
  seen.add(value)
  if (Array.isArray(value)) {
    for (const entry of value) assertSafeJson(entry, seen, depth + 1)
  } else {
    if (!isRecord(value)) throw invalidRequest()
    const prototype = Object.getPrototypeOf(value) as unknown
    if (prototype !== Object.prototype && prototype !== null) throw invalidRequest()
    for (const [key, entry] of Object.entries(value)) {
      if (!wellFormedUTF16(key) || SENSITIVE_KEY.test(securityKey(key))) throw invalidRequest()
      assertSafeJson(entry, seen, depth + 1)
    }
  }
  seen.delete(value)
}

function canonicalResourceId(apiVersion: string, kind: string, namespace: string, name: string): string {
  const parts = apiVersion.split('/')
  if (parts.length > 2 || parts.some((part) => part.length === 0)) throw invalidRequest()
  const group = parts.length === 2 ? parts[0]! : 'core'
  const effectiveNamespace = namespace || (resourceScope(apiVersion, kind) === 'namespaced' ? 'default' : '')
  return `${group}/${kind}/${effectiveNamespace || '<cluster>'}/${name}`
}

function assertNoForbiddenPayloadKeys(value: unknown, depth = 0): void {
  if (depth > 100) throw invalidRequest()
  if (Array.isArray(value)) {
    for (const entry of value) assertNoForbiddenPayloadKeys(entry, depth + 1)
    return
  }
  if (!isRecord(value)) return
  for (const [key, entry] of Object.entries(value)) {
    if (FORBIDDEN_PAYLOAD_KEYS.has(securityKey(key))) throw invalidRequest()
    assertNoForbiddenPayloadKeys(entry, depth + 1)
  }
}

function stripForbiddenPayloadKeys(value: unknown, depth = 0): unknown {
  if (depth > 100) throw invalidRequest()
  if (Array.isArray(value)) return value.map((entry) => stripForbiddenPayloadKeys(entry, depth + 1))
  if (!isRecord(value)) return value
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !FORBIDDEN_PAYLOAD_KEYS.has(securityKey(key)))
    .map(([key, entry]) => [key, stripForbiddenPayloadKeys(entry, depth + 1)]))
}

function validatePayload(value: unknown): void {
  if (!isRecord(value) || !onlyFields(value, ['apiVersion', 'kind', 'metadata', 'spec', 'data'])) {
    throw invalidRequest()
  }
  requiredString(value.apiVersion)
  const kind = requiredString(value.kind)
  if (!isRecord(value.metadata) || !onlyFields(value.metadata, ['name', 'namespace', 'labels'])) {
    throw invalidRequest()
  }
  requiredString(value.metadata.name)
  requiredString(value.metadata.namespace, true)
  if (value.metadata.labels !== undefined) stringMap(value.metadata.labels)
  if (value.spec !== undefined) {
    if (!isRecord(value.spec)) throw invalidRequest()
    assertNoForbiddenPayloadKeys(value.spec)
  }
  if (value.data !== undefined) {
    if (kind !== 'ConfigMap') throw invalidRequest()
    stringMap(value.data)
  }
}

function compareMapKeys(left: string, right: string): number {
  const leftBytes = KEY_ENCODER.encode(left)
  const rightBytes = KEY_ENCODER.encode(right)
  const length = Math.min(leftBytes.length, rightBytes.length)
  for (let index = 0; index < length; index += 1) {
    const difference = leftBytes[index]! - rightBytes[index]!
    if (difference !== 0) return difference
  }
  return leftBytes.length - rightBytes.length
}

class SortedAIJSONMap {
  constructor(readonly entries: ReadonlyArray<readonly [string, unknown]>) {}
}

function sortedJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((entry) => sortedJson(entry))
  if (!isRecord(value)) return value
  return new SortedAIJSONMap(Object.keys(value).sort(compareMapKeys)
    .map((key) => [key, sortedJson(value[key])] as const))
}

function sortedStringMap(value: Record<string, string>): SortedAIJSONMap {
  return new SortedAIJSONMap(Object.keys(value).sort(compareMapKeys).map((key) => [key, value[key]] as const))
}

export function stringifyAIJSON(value: unknown): string {
  if (value instanceof SortedAIJSONMap) {
    return `{${value.entries.map(([key, entry]) => `${stringifyAIJSON(key)}:${stringifyAIJSON(entry)}`).join(',')}}`
  }
  if (Array.isArray(value)) return `[${value.map((entry) => stringifyAIJSON(entry)).join(',')}]`
  if (isRecord(value)) {
    return `{${Object.entries(value).filter(([, entry]) => entry !== undefined)
      .map(([key, entry]) => `${stringifyAIJSON(key)}:${stringifyAIJSON(entry)}`).join(',')}}`
  }
  const serialized = JSON.stringify(value)
  if (serialized === undefined) throw invalidRequest()
  return serialized.replace(/&/g, '\\u0026').replace(/</g, '\\u003c').replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')
}

function canonicalPayload(payload: AIResourcePayload): Record<string, unknown> {
  const metadata: Record<string, unknown> = {
    name: payload.metadata.name,
    namespace: payload.metadata.namespace,
    ...(payload.metadata.labels !== undefined && Object.keys(payload.metadata.labels).length > 0
      ? { labels: sortedStringMap(payload.metadata.labels) }
      : {}),
  }
  return {
    apiVersion: payload.apiVersion,
    kind: payload.kind,
    metadata,
    ...(payload.spec !== undefined ? { spec: sortedJson(payload.spec) } : {}),
    ...(payload.data !== undefined ? { data: sortedStringMap(payload.data) } : {}),
  }
}

function canonicalContext(context: AIContext): Record<string, unknown> {
  return {
    resources: context.resources.map((resource) => ({
      id: resource.id,
      apiVersion: resource.apiVersion,
      kind: resource.kind,
      name: resource.name,
      namespace: resource.namespace,
      ...(resource.labels !== undefined && Object.keys(resource.labels).length > 0
        ? { labels: sortedStringMap(resource.labels) }
        : {}),
      ...(resource.desired !== undefined ? { desired: canonicalPayload(resource.desired) } : {}),
      ...(resource.observed !== undefined ? { observed: canonicalPayload(resource.observed) } : {}),
      ...(resource.observation !== undefined ? {
        observation: {
          uid: resource.observation.uid,
          resourceVersion: resource.observation.resourceVersion,
          generation: resource.observation.generation,
          observedAt: resource.observation.observedAt,
        },
      } : {}),
      ...(resource.drift !== undefined ? {
        drift: {
          status: resource.drift.status,
          changedPaths: resource.drift.changedPaths,
          unknownPaths: resource.drift.unknownPaths,
        },
      } : {}),
    })),
    telemetry: (context.telemetry ?? []).map((series) => ({
      provider: series.provider,
      metric: series.metric,
      labels: sortedStringMap(series.labels),
      points: series.points.map((point) => ({ timestamp: point.timestamp, value: point.value })),
    })),
  }
}

function serializeValidatedContext(context: AIContext): string {
  return stringifyAIJSON(canonicalContext(context))
}

function validateContext(value: unknown): AIContext {
  if (!isRecord(value) || !onlyFields(value, ['resources', 'telemetry']) ||
    !Array.isArray(value.resources) || value.resources.length > MAX_RESOURCES ||
    (value.telemetry !== undefined && (!Array.isArray(value.telemetry) || value.telemetry.length > MAX_TELEMETRY))) {
    throw invalidRequest()
  }

  const normalized = { resources: value.resources, telemetry: value.telemetry ?? [] }
  for (const resource of normalized.resources) {
    if (!isRecord(resource) || !onlyFields(resource, [
      'id', 'apiVersion', 'kind', 'name', 'namespace', 'labels', 'desired', 'observed', 'observation', 'drift',
    ])) throw invalidRequest()
    const id = requiredString(resource.id)
    const apiVersion = requiredString(resource.apiVersion)
    const kind = requiredString(resource.kind)
    const name = requiredString(resource.name)
    const namespace = requiredString(resource.namespace, true)
    if (id !== canonicalResourceId(apiVersion, kind, namespace, name)) throw invalidRequest()
    if (resource.labels !== undefined) stringMap(resource.labels)
    if (resource.observed !== undefined && resource.observation === undefined) throw invalidRequest()
    for (const payload of [resource.desired, resource.observed]) {
      if (payload === undefined) continue
      validatePayload(payload)
      if (!isRecord(payload) || !isRecord(payload.metadata) || payload.apiVersion !== apiVersion ||
        payload.kind !== kind || payload.metadata.name !== name || payload.metadata.namespace !== namespace) {
        throw invalidRequest()
      }
    }
    if (resource.observation !== undefined) {
      if (!isRecord(resource.observation) ||
        !onlyFields(resource.observation, ['uid', 'resourceVersion', 'generation', 'observedAt'])) {
        throw invalidRequest()
      }
      requiredString(resource.observation.uid)
      requiredString(resource.observation.resourceVersion)
      requiredString(resource.observation.observedAt)
      if (!Number.isSafeInteger(resource.observation.generation) || (resource.observation.generation as number) < 0) {
        throw invalidRequest()
      }
    }
    if (resource.drift !== undefined) {
      if (!isRecord(resource.drift) || !onlyFields(resource.drift, ['status', 'changedPaths', 'unknownPaths']) ||
        typeof resource.drift.status !== 'string' || !DRIFT_STATUSES.has(resource.drift.status as DriftStatus)) {
        throw invalidRequest()
      }
      stringArray(resource.drift.changedPaths)
      stringArray(resource.drift.unknownPaths)
    }
  }

  for (const telemetry of normalized.telemetry) {
    if (!isRecord(telemetry) || !onlyFields(telemetry, ['provider', 'metric', 'labels', 'points']) ||
      (telemetry.provider !== 'prometheus' && telemetry.provider !== 'opentelemetry')) {
      throw invalidRequest()
    }
    requiredString(telemetry.metric, true)
    const labels = stringMap(telemetry.labels)
    if (Object.keys(labels).some((key) => !TELEMETRY_LABELS.has(key)) ||
      !Array.isArray(telemetry.points) || telemetry.points.length > MAX_POINTS) throw invalidRequest()
    for (const point of telemetry.points) {
      if (!isRecord(point) || !onlyFields(point, ['timestamp', 'value'])) throw invalidRequest()
      requiredString(point.timestamp)
      requiredString(point.value, true)
    }
  }

  assertSafeJson(normalized)
  let serialized: string
  try {
    serialized = serializeValidatedContext(normalized as AIContext)
  } catch {
    throw invalidRequest()
  }
  if (new TextEncoder().encode(serialized).byteLength > MAX_CONTEXT_BYTES) throw invalidRequest()
  return JSON.parse(serialized) as AIContext
}

interface SanitizedNode {
  source: ResourceNode
  payload: AIResourcePayload
}

function sanitizeNode(node: ResourceNode): SanitizedNode {
  if (!isRecord(node) || !isRecord(node.raw)) throw invalidRequest()
  const rawKind = isRecord(node.raw) ? node.raw.kind : undefined
  if ((typeof node.kind === 'string' && /^(?:secret|secretlist)$/i.test(node.kind)) ||
    (typeof rawKind === 'string' && /^(?:secret|secretlist)$/i.test(rawKind))) throw invalidRequest()
  assertSafeJson(node.raw)

  const redacted = redactResource(node.raw)
  const apiVersion = requiredString(redacted.apiVersion)
  const kind = requiredString(redacted.kind)
  if (kind !== node.kind || !isRecord(redacted.metadata)) throw invalidRequest()
  const name = requiredString(redacted.metadata.name)
  const namespace = redacted.metadata.namespace === undefined
    ? requiredString(node.namespace, true)
    : requiredString(redacted.metadata.namespace, true)
  if (name !== node.name || namespace !== node.namespace) throw invalidRequest()
  const metadata: AIResourcePayload['metadata'] = { name, namespace }
  if (redacted.metadata.labels !== undefined) {
    const labels = stringMap(redacted.metadata.labels)
    if (Object.keys(labels).length > 0) metadata.labels = labels
  }

  const payload: AIResourcePayload = { apiVersion, kind, metadata }
  if (redacted.spec !== undefined) {
    if (!isRecord(redacted.spec)) throw invalidRequest()
    payload.spec = stripForbiddenPayloadKeys(redacted.spec) as Record<string, unknown>
  }
  if (kind === 'ConfigMap' && redacted.data !== undefined) payload.data = stringMap(redacted.data)
  return { source: node, payload }
}

function sanitizeTelemetry(series: TelemetrySeries, provider: TelemetryQueryResult['provider']): AITelemetryContext {
  if (!isRecord(series) || !Array.isArray(series.values)) throw invalidRequest()
  assertSafeJson(series.labels)
  const allLabels = stringMap(series.labels)
  const labels = Object.fromEntries(Object.entries(allLabels).filter(([key]) => TELEMETRY_LABELS.has(key)))
  const points = series.values.slice(0, MAX_POINTS).map((point) => {
    if (!isRecord(point)) throw invalidRequest()
    return { timestamp: requiredString(point.timestamp), value: requiredString(point.value, true) }
  })
  return { provider, metric: requiredString(series.metric, true), labels, points }
}

function observationFor(node: ResourceNode): AIObservation {
  if (node.provenance !== 'observed' || node.synthetic !== false || node.observed === undefined) {
    throw invalidRequest()
  }
  const observed = node.observed
  assertSafeJson(observed)
  requiredString(observed.uid)
  requiredString(observed.resourceVersion)
  requiredString(observed.observedAt)
  requiredString(observed.context)
  if (!Number.isSafeInteger(observed.generation) || observed.generation < 0) throw invalidRequest()
  return {
    uid: observed.uid,
    resourceVersion: observed.resourceVersion,
    generation: observed.generation,
    observedAt: observed.observedAt,
  }
}

export function buildAIContext(
  entries: readonly DriftEntry[],
  telemetryResult?: TelemetryQueryResult,
): AIContext {
  if (!Array.isArray(entries) || entries.length > MAX_RESOURCES) throw invalidRequest()
  const resources: AIResourceContext[] = entries.map((entry) => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) throw invalidRequest()
    const desired = entry.desired === undefined ? undefined : sanitizeNode(entry.desired)
    const observation = entry.observed === undefined ? undefined : observationFor(entry.observed)
    const observed = entry.observed === undefined ? undefined : sanitizeNode(entry.observed)
    const primary = observed ?? desired
    if (!primary) throw invalidRequest()
    // Preserve declared labels when present; observed metadata remains nested and is never merged.
    const labelSource = desired && Object.keys(desired.source.labels).length > 0 ? desired : primary
    const labels = stringMap(labelSource.source.labels)
    const resource: AIResourceContext = {
      id: requiredString(entry.id),
      apiVersion: primary.payload.apiVersion,
      kind: primary.payload.kind,
      name: primary.source.name,
      namespace: primary.source.namespace,
      ...(Object.keys(labels).length > 0 ? { labels } : {}),
      ...(desired ? { desired: desired.payload } : {}),
      ...(observed ? { observed: observed.payload } : {}),
      ...(observation ? { observation } : {}),
      drift: {
        status: entry.status,
        changedPaths: stringArray(entry.changedPaths),
        unknownPaths: stringArray(entry.unknownPaths),
      },
    }
    return resource
  })

  const context: AIContext = { resources }
  if (telemetryResult !== undefined) {
    if (!isRecord(telemetryResult) || !Array.isArray(telemetryResult.series)) throw invalidRequest()
    context.telemetry = telemetryResult.series.slice(0, MAX_TELEMETRY).map((series) =>
      sanitizeTelemetry(series, telemetryResult.provider))
  }
  return validateContext(context)
}

export function assertSafeAIContent(value: string): void {
  assertSafeJson(value)
}

export function validateAIContext(value: unknown): AIContext {
  return validateContext(value)
}

export function serializeAIContext(value: unknown): string {
  return serializeValidatedContext(validateContext(value))
}
