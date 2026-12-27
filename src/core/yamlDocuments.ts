// SPDX-License-Identifier: AGPL-3.0-only
import { isNode, isScalar, parseAllDocuments, visit, YAMLParseError } from 'yaml'
import type { DocumentOptions, ParseOptions, SchemaOptions, Document } from 'yaml'

const DUPLICATE_KEY_MESSAGE = 'Map keys must be unique'

// The library compares each key with every earlier key, which is quadratic for large maps.
// Checking with one Set per map keeps the same error, code, and position in linear time.
export function markDuplicateKeys(document: Document.Parsed): void {
  let added = false
  visit(document, {
    Map(_key, map) {
      const seen = new Set<unknown>()
      for (const pair of map.items) {
        const identity = isScalar(pair.key) ? pair.key.value : pair.key
        if (!seen.has(identity)) {
          seen.add(identity)
          continue
        }
        const start = (isNode(pair.key) ? pair.key.range?.[0] : undefined) ?? map.range?.[0] ?? 0
        document.errors.push(new YAMLParseError([start, start + 1], 'DUPLICATE_KEY', DUPLICATE_KEY_MESSAGE))
        added = true
      }
    },
  })
  if (added) document.errors.sort((left, right) => left.pos[0] - right.pos[0])
}

export function parseYamlDocuments(
  source: string,
  options?: ParseOptions & DocumentOptions & SchemaOptions,
): ReturnType<typeof parseAllDocuments> {
  const documents = parseAllDocuments(source, { ...options, uniqueKeys: false })
  for (const document of documents) markDuplicateKeys(document)
  return documents
}
