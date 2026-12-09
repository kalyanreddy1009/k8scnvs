// SPDX-License-Identifier: AGPL-3.0-only
import { parseDocument } from 'yaml'

import { isRecord, stringRecord } from './model'
import { sourceHasSecretHint } from './secretHints'

const REDACTED_VALUE = '••••••'
const LAST_APPLIED_ANNOTATION = 'kubectl.kubernetes.io/last-applied-configuration'

function cloneValue(value: unknown, seen: WeakMap<object, unknown>): unknown {
  if ((typeof value !== 'object' && typeof value !== 'function') || value === null) return value

  const existing = seen.get(value)
  if (existing !== undefined) return existing

  if (Array.isArray(value)) {
    const clone: unknown[] = []
    seen.set(value, clone)
    for (const entry of value) clone.push(cloneValue(entry, seen))
    return clone
  }

  if (isRecord(value)) {
    const clone = Object.create(null) as Record<string, unknown>
    seen.set(value, clone)
    for (const [key, entry] of Object.entries(value)) {
      clone[key] = cloneValue(entry, seen)
    }
    return clone
  }

  return value
}

function isManifest(value: unknown): boolean {
  return isRecord(value) && typeof value.apiVersion === 'string' && typeof value.kind === 'string'
}

function isEmbeddedManifest(value: unknown): boolean {
  if (typeof value !== 'string' || value.trim() === '') return false
  try {
    const document = parseDocument(value, { prettyErrors: false })
    if (document.errors.length > 0) return sourceHasSecretHint(value)
    const parsed = document.toJS({ maxAliasCount: 20 }) as unknown
    return isManifest(parsed) || (isRecord(parsed) && Array.isArray(parsed.items) && parsed.items.some(isManifest))
  } catch {
    return sourceHasSecretHint(value)
  }
}

function redactSecretFields(resource: Record<string, unknown>): void {
  if (resource.kind !== 'Secret') return
  for (const field of ['data', 'stringData']) {
    if (!Object.hasOwn(resource, field)) continue
    const values = resource[field]
    if (!isRecord(values)) {
      resource[field] = REDACTED_VALUE
      continue
    }
    for (const key of Object.keys(values)) values[key] = REDACTED_VALUE
  }
}

function redactTree(value: unknown, seen: WeakSet<object>): void {
  if (typeof value !== 'object' || value === null || seen.has(value)) return
  seen.add(value)

  if (Array.isArray(value)) {
    for (const entry of value) redactTree(entry, seen)
    return
  }
  if (!isRecord(value)) return

  redactSecretFields(value)
  if (isRecord(value.metadata) && isRecord(value.metadata.annotations)) {
    for (const [key, annotation] of Object.entries(value.metadata.annotations)) {
      if (key === LAST_APPLIED_ANNOTATION || isEmbeddedManifest(annotation)) {
        value.metadata.annotations[key] = REDACTED_VALUE
      }
    }
  }
  for (const entry of Object.values(value)) redactTree(entry, seen)
}

export function redactResource(raw: Record<string, unknown>): Record<string, unknown> {
  const redacted = cloneValue(raw, new WeakMap()) as Record<string, unknown>
  redactTree(redacted, new WeakSet())
  return redacted
}

export function redactedAnnotations(value: unknown): Record<string, string> {
  const annotations = stringRecord(value)
  for (const [key, annotation] of Object.entries(annotations)) {
    if (key === LAST_APPLIED_ANNOTATION || isEmbeddedManifest(annotation)) {
      annotations[key] = REDACTED_VALUE
    }
  }
  return annotations
}

export function safeParserMessage(message: string, source: string): string {
  return sourceHasSecretHint(source)
    ? 'Details redacted because this input may contain sensitive values.'
    : message
}
