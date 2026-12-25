// SPDX-License-Identifier: AGPL-3.0-only
import { analyzeManifestSet } from '../core'
import { validateManifestSchemas } from '../schema/schema'
import { sourceMayContainSecret } from '../persistence/secrets'

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent) => void) | null
  postMessage: (value: unknown) => void
}

scope.onmessage = async (event) => {
  const { id, files, previousAnalysis, includeSchemas } = event.data
  try {
    // The diagram does not wait for the schemas, which may still have to be downloaded.
    scope.postMessage({ id, analysis: analyzeManifestSet(files, previousAnalysis) })
    const schemaDiagnostics = includeSchemas
      ? (await Promise.all(files.map((file: { fileName: string; source: string }) =>
          validateManifestSchemas(file.source, file.fileName)))).flat()
      : []
    scope.postMessage({ id, schemaDiagnostics })
  } catch (error) {
    const sensitive = files.some((file: { source: string }) => sourceMayContainSecret(file.source))
    scope.postMessage({
      id,
      error: sensitive
        ? 'Analysis failed without exposing source details.'
        : error instanceof Error ? error.message : 'Analysis failed for an unknown reason.',
    })
  }
}
