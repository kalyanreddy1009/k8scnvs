// SPDX-License-Identifier: AGPL-3.0-only
import { parseAllDocuments } from 'yaml'
import { sourceHasSecretHint } from '../core/secretHints'

const LAST_APPLIED_ANNOTATION = 'kubectl.kubernetes.io/last-applied-configuration'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function containsSecret(value: unknown, seen: WeakSet<object>, depth: number): boolean {
  if (typeof value !== 'object' || value === null || seen.has(value)) return false
  if (depth > 100) return true
  seen.add(value)
  if (Array.isArray(value)) {
    return value.some((entry) => containsSecret(entry, seen, depth + 1))
  }
  if (!isRecord(value)) return false
  if (value.kind === 'Secret') return true

  if (isRecord(value.metadata) && isRecord(value.metadata.annotations)) {
    for (const [key, annotation] of Object.entries(value.metadata.annotations)) {
      if (typeof annotation !== 'string') continue
      if (key === LAST_APPLIED_ANNOTATION && sourceHasSecretHint(annotation)) return true
      if (sourceMayContainSecret(annotation, depth + 1)) return true
    }
  }
  return Object.values(value).some((entry) => containsSecret(entry, seen, depth + 1))
}

// Fail closed when the document cannot be fully analysed: an escaped or folded kind
// (for example a unicode escape in the kind value) is invisible to the plain-text hint.
function unparsableSourceMayHideSecret(source: string): boolean {
  return sourceHasSecretHint(source) || (source.includes('\\') && /kind/i.test(source))
}

export function sourceMayContainSecret(source: string, depth = 0): boolean {
  if (source.trim() === '') return false
  // Explicit keys, escapes, and line continuations can conceal a Secret kind from the hint.
  if (!source.includes('Secret') && !source.includes('\\') && !sourceHasSecretHint(source)) return false
  if (depth > 20) return true

  let documents: ReturnType<typeof parseAllDocuments>
  try {
    documents = parseAllDocuments(source, { version: '1.2', merge: true, prettyErrors: false })
  } catch {
    return unparsableSourceMayHideSecret(source)
  }

  if (documents.some((document) => document.errors.length > 0) && unparsableSourceMayHideSecret(source)) return true
  for (const document of documents) {
    if (document.errors.length > 0 || document.contents == null) continue
    try {
      if (containsSecret(document.toJS({ maxAliasCount: 100 }), new WeakSet(), depth)) return true
    } catch {
      if (unparsableSourceMayHideSecret(source)) return true
    }
  }
  return false
}
