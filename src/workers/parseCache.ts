// SPDX-License-Identifier: AGPL-3.0-only
import { parseManifest } from '../core/parser'

const DEFAULT_FILE_NAME = 'manifest.yaml'

type ParseFunction = typeof parseManifest
type ParseResult = ReturnType<ParseFunction>

interface CachedFile {
  source: string
  result: ParseResult
}

export interface ParseCache {
  /** Returns the cached result when the source is unchanged; otherwise parses again. */
  parse: ParseFunction
  /** Drops every file that is not in the list, so removed files do not stay in memory. */
  keepOnly: (fileNames: readonly string[]) => void
}

/**
 * Results are shared between runs, so callers must treat them as read-only.
 */
export function createParseCache(parse: ParseFunction = parseManifest): ParseCache {
  const files = new Map<string, CachedFile>()

  return {
    // The default name matches parseManifest, so an unnamed source has one cache key.
    parse(source, fileName = DEFAULT_FILE_NAME) {
      const cached = files.get(fileName)
      if (cached && cached.source === source) return cached.result
      const result = parse(source, fileName)
      files.set(fileName, { source, result })
      return result
    },
    keepOnly(fileNames) {
      const keep = new Set(fileNames)
      for (const fileName of files.keys()) {
        if (!keep.has(fileName)) files.delete(fileName)
      }
    },
  }
}
