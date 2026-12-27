// SPDX-License-Identifier: AGPL-3.0-only
import { parseYamlDocuments } from '../core/yamlDocuments'
import { sourceHasSecretHint } from '../core/secretHints'

const LAST_APPLIED_ANNOTATION = 'kubectl.kubernetes.io/last-applied-configuration'
const LARGE_SOURCE_CHARS = 64 * 1024
// One object stays below 1 MiB in Kubernetes, but a List of dashboards can pass it. A larger document with a hint counts
// as a Secret without being parsed, which would hold up the page.
const MAX_CHECKED_DOCUMENT_CHARS = 2 * 1024 * 1024
// Only line feeds end a line in YAML. The "m" flag would also split at line breaks that YAML ignores, inside a document.
const DOCUMENT_START_LINE = /(?<=^|\n)(?=---(?:[ \t\r\n]|$))/
const DIRECTIVE_LINE = /(?:^|\n)%/
const PLAIN_SECRET_KIND = /["']?kind["']?[ \t]*:[ \t]*["']?Secret\b/
const MAX_REMEMBERED_CHARS = 32 * 1024 * 1024
// Texts already found to hold no Secret, so a save or an edit only checks what changed. A text that does hold a Secret
// is never kept, so no Secret stays in memory because of it.
const knownClean = new Set<string>()
let rememberedChars = 0

function isKnownClean(text: string): boolean {
  if (!knownClean.has(text)) return false
  // Re-adding moves the text to the end, so the oldest unused text is removed first.
  knownClean.delete(text)
  knownClean.add(text)
  return true
}

function rememberClean(text: string): void {
  if (text.length > MAX_REMEMBERED_CHARS || knownClean.has(text)) return
  knownClean.add(text)
  rememberedChars += text.length
  for (const oldest of knownClean) {
    if (rememberedChars <= MAX_REMEMBERED_CHARS) break
    knownClean.delete(oldest)
    rememberedChars -= oldest.length
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// A ConfigMap may hold a whole Secret manifest as text in one of its data entries.
function configMapDataHoldsSecret(data: Record<string, unknown>, depth: number): boolean {
  return Object.values(data).some(
    (entry) => typeof entry === 'string' && sourceHasSecretHint(entry) && sourceMayContainSecret(entry, depth + 1),
  )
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
  if (value.kind === 'ConfigMap' && isRecord(value.data) && configMapDataHoldsSecret(value.data, depth)) return true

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

// Cheap checks shared by whole sources and single documents; false means no Secret is possible.
function hasSecretHint(source: string): boolean {
  if (source.trim() === '') return false
  // Explicit keys, escapes, and line continuations can conceal a Secret kind from the hint.
  return source.includes('Secret') || source.includes('\\') || sourceHasSecretHint(source)
}

function documentPartsOf(source: string): string[] {
  // A directive belongs to the document that follows it, so splitting could separate them: check the whole source.
  if (DIRECTIVE_LINE.test(source)) return [source]
  return source.split(DOCUMENT_START_LINE)
}

function partMayContainSecret(part: string): boolean {
  if (!hasSecretHint(part)) return false
  if (isKnownClean(part)) return false
  if (part.length > MAX_CHECKED_DOCUMENT_CHARS) return true
  const answer = parsedSourceMayContainSecret(part, 1)
  if (!answer) rememberClean(part)
  return answer
}

// A file with a Secret is never remembered, so every save would read all of it again. The document that says so plainly
// settles the answer on its own. A "false" here means nothing: the full check still follows.
function hasPlainSecretDocument(source: string): boolean {
  return PLAIN_SECRET_KIND.test(source)
    && documentPartsOf(source).some((part) => PLAIN_SECRET_KIND.test(part) && partMayContainSecret(part))
}

function parsedSourceMayContainSecret(source: string, depth: number): boolean {
  let documents: ReturnType<typeof parseYamlDocuments>
  try {
    documents = parseYamlDocuments(source, { version: '1.2', merge: true, prettyErrors: false })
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

export function sourceMayContainSecret(source: string, depth = 0): boolean {
  if (!hasSecretHint(source)) return false
  if (depth > 20) return true
  if (depth > 0) return parsedSourceMayContainSecret(source, depth)
  if (isKnownClean(source)) return false
  if (hasPlainSecretDocument(source)) return true

  const answer =
    source.length > LARGE_SOURCE_CHARS
      ? documentPartsOf(source).some((part) => partMayContainSecret(part))
      : parsedSourceMayContainSecret(source, depth)
  if (!answer) rememberClean(source)
  return answer
}
