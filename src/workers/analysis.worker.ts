// SPDX-License-Identifier: AGPL-3.0-only
import { analyzeManifestSet, parseManifest } from '../core'
import type { Diagnostic } from '../core'
import { validateManifestSchemas } from '../schema/schema'
import { sourceMayContainSecret } from '../persistence/secrets'
import { createParseCache } from './parseCache'

interface AnalysisFile {
  fileName: string
  source: string
}

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent) => void) | null
  postMessage: (value: unknown) => void
}

// One cache for the worker's life, so an edit only parses the file that changed.
let parseCount = 0
const parseCache = createParseCache((source, fileName) => {
  parseCount += 1
  return parseManifest(source, fileName)
})

/** The id of the newest job. An older job stops as soon as it notices. */
let latest = 0

function nextTurn(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

/** Parses the files through the cache. Gives way after each real parse. Returns false when superseded. */
async function parseFiles(id: number, files: AnalysisFile[]): Promise<boolean> {
  for (const file of files) {
    const before = parseCount
    parseCache.parse(file.source, file.fileName)
    if (parseCount === before) continue
    await nextTurn()
    if (latest !== id) return false
  }
  parseCache.keepOnly(files.map((file) => file.fileName))
  return true
}

async function validateSchemas(files: AnalysisFile[]): Promise<Diagnostic[]> {
  return (await Promise.all(files.map((file) => validateManifestSchemas(file.source, file.fileName)))).flat()
}

scope.onmessage = async (event) => {
  const { id, files, previousAnalysis, includeSchemas } = event.data
  latest = id
  scope.postMessage({ id, started: true })
  try {
    if (!(await parseFiles(id, files))) return
    // The diagram does not wait for the schemas, which may still have to be downloaded.
    scope.postMessage({ id, analysis: analyzeManifestSet(files, previousAnalysis, parseCache.parse) })
    if (latest !== id) return
    const schemaDiagnostics = includeSchemas ? await validateSchemas(files) : []
    if (latest !== id) return
    scope.postMessage({ id, schemaDiagnostics })
  } catch (error) {
    const sensitive = files.some((file: AnalysisFile) => sourceMayContainSecret(file.source))
    scope.postMessage({
      id,
      error: sensitive
        ? 'Analysis failed without exposing source details.'
        : error instanceof Error ? error.message : 'Analysis failed for an unknown reason.',
    })
  }
}
