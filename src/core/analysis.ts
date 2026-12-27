// SPDX-License-Identifier: AGPL-3.0-only
import { buildResourceGraph } from './graph'
import { displayName, hasErrors } from './model'
import { parseManifest } from './parser'
import type {
  AnalysisResult,
  Diagnostic,
  DocumentAnalysis,
  ManifestSource,
  NormalizedResource,
  ResourceNode,
} from './model'

function documentKey(fileName: string, document: number): string {
  return `${fileName}\0${document}`
}

function diagnosticFile(diagnostic: Diagnostic, inputs: ManifestSource[]): string | undefined {
  return diagnostic.file ?? (inputs.length === 1 ? inputs[0]?.fileName : undefined)
}

export function analyzeManifestSet(
  inputs: ManifestSource[],
  previousAnalysis?: AnalysisResult,
  parse: typeof parseManifest = parseManifest,
): AnalysisResult {
  const parsedFiles = inputs.map((input) => ({
    ...input,
    parsed: parse(input.source, input.fileName),
  }))
  const invalidDocuments = new Set<string>()
  const duplicateDiagnostics: Diagnostic[] = []
  const resources: NormalizedResource[] = []
  const resourcesById = new Map<string, NormalizedResource>()

  for (const [fileIndex, file] of parsedFiles.entries()) {
    for (const resource of file.parsed.resources) {
      const existing = resourcesById.get(resource.id)
      if (existing) {
        duplicateDiagnostics.push({
          id: `duplicate-resource-set-${fileIndex}-${resource.source.document}-${resource.source.item ?? 'doc'}`,
          severity: 'error',
          message: `Duplicate ${resource.kind} "${displayName(resource)}"; first declared in ${existing.source.file} at line ${existing.source.line}; duplicate declared in ${resource.source.file} at line ${resource.source.line}.`,
          ...resource.source,
          resourceId: resource.id,
        })
        invalidDocuments.add(documentKey(file.fileName, resource.source.document))
        continue
      }
      resourcesById.set(resource.id, resource)
      resources.push(resource)
    }

    const hasGlobalError = file.parsed.diagnostics.some(
      (diagnostic) => diagnostic.severity === 'error' && diagnostic.document === undefined,
    )
    if (hasGlobalError) {
      for (let document = 0; document < file.parsed.documentCount; document += 1) {
        invalidDocuments.add(documentKey(file.fileName, document))
      }
    }
  }

  // Parser ids carry no file name, so later files get a suffix on a copy; cached results stay unchanged.
  const parsedDiagnostics = parsedFiles.flatMap((file, fileIndex) => (
    fileIndex === 0 ? file.parsed.diagnostics : file.parsed.diagnostics.map((diagnostic) => ({ ...diagnostic, id: `${diagnostic.id}-file-${fileIndex}` }))
  ))
  const initialDiagnostics = [...parsedDiagnostics, ...duplicateDiagnostics]
  for (const diagnostic of initialDiagnostics) {
    const fileName = diagnosticFile(diagnostic, inputs)
    if (diagnostic.severity === 'error' && diagnostic.document !== undefined && fileName) {
      invalidDocuments.add(documentKey(fileName, diagnostic.document))
    }
  }

  let currentResources = resources.filter(
    (resource) => !invalidDocuments.has(documentKey(resource.source.file, resource.source.document)),
  )
  let currentGraph = buildResourceGraph(currentResources, initialDiagnostics)
  const initialInvalidCount = invalidDocuments.size
  for (const diagnostic of currentGraph.diagnostics) {
    const fileName = diagnosticFile(diagnostic, inputs)
    if (diagnostic.severity === 'error' && diagnostic.document !== undefined && fileName) {
      invalidDocuments.add(documentKey(fileName, diagnostic.document))
    }
  }
  if (invalidDocuments.size !== initialInvalidCount) {
    currentResources = resources.filter(
      (resource) => !invalidDocuments.has(documentKey(resource.source.file, resource.source.document)),
    )
    currentGraph = buildResourceGraph(currentResources, currentGraph.diagnostics)
  }

  const resourceIdsByDocument = new Map<string, string[]>()
  for (const resource of currentResources) {
    const key = documentKey(resource.source.file, resource.source.document)
    const ids = resourceIdsByDocument.get(key)
    if (ids) ids.push(resource.id)
    else resourceIdsByDocument.set(key, [resource.id])
  }

  const documents: DocumentAnalysis[] = []
  const staleResources: NormalizedResource[] = []
  const staleNodes: ResourceNode[] = []
  for (const file of parsedFiles) {
    for (let document = 0; document < file.parsed.documentCount; document += 1) {
      if (!invalidDocuments.has(documentKey(file.fileName, document))) {
        documents.push({
          file: file.fileName,
          document,
          valid: true,
          stale: false,
          resourceIds: resourceIdsByDocument.get(documentKey(file.fileName, document)) ?? [],
          diagnostics: [],
        })
        continue
      }

      const previousDocument = previousAnalysis?.documents.find((candidate) =>
        candidate.document === document &&
        (candidate.file ?? (inputs.length === 1 ? file.fileName : undefined)) === file.fileName,
      )
      const canRestore = previousAnalysis && previousDocument && (previousDocument.valid || previousDocument.stale)
      if (canRestore) {
        staleResources.push(...previousAnalysis.resources
          .filter((resource) => resource.source.file === file.fileName && resource.source.document === document)
          .map((resource) => ({ ...resource, stale: true })))
        staleNodes.push(...previousAnalysis.graph.nodes
          .filter((node) => node.source?.file === file.fileName && node.source.document === document)
          .map((node) => ({ ...node, stale: true })))
        documents.push({
          file: file.fileName,
          document,
          valid: false,
          stale: true,
          resourceIds: previousDocument.resourceIds,
          diagnostics: [],
        })
      } else {
        documents.push({
          file: file.fileName,
          document,
          valid: false,
          stale: false,
          resourceIds: [],
          diagnostics: [],
        })
      }
    }
  }

  const nodes = [...currentGraph.nodes]
  const nodeIds = new Set(nodes.map((node) => node.id))
  for (const staleNode of staleNodes) {
    if (!nodeIds.has(staleNode.id)) {
      nodes.push(staleNode)
      nodeIds.add(staleNode.id)
    }
  }

  const currentEdgeIds = new Set(currentGraph.edges.map((edge) => edge.id))
  const staleNodeIds = new Set(staleNodes.map((node) => node.id))
  const staleEdges = (previousAnalysis?.graph.edges ?? [])
    .filter((edge) => {
      if (currentEdgeIds.has(edge.id) || !nodeIds.has(edge.source) || !nodeIds.has(edge.target)) return false
      return staleNodeIds.has(edge.source) || staleNodeIds.has(edge.target)
    })
    .map((edge) => ({ ...edge, stale: true }))

  const supplementalDiagnostics = documents.flatMap((document): Diagnostic[] => {
    if (document.valid) return []
    const prefix = inputs.length > 1 ? `${document.file} document ${document.document + 1}` : `Document ${document.document + 1}`
    return [{
      id: `${document.stale ? 'document-stale' : 'document-no-valid'}-${document.file}-${document.document}`,
      severity: 'info',
      message: document.stale
        ? `${prefix} is invalid; showing its last valid configuration.`
        : `${prefix} has no valid configuration yet.`,
      document: document.document,
      file: document.file,
    }]
  })
  const seenDiagnosticIds = new Set<string>()
  const diagnostics = [...currentGraph.diagnostics, ...supplementalDiagnostics].filter((diagnostic) => {
    if (seenDiagnosticIds.has(diagnostic.id)) return false
    seenDiagnosticIds.add(diagnostic.id)
    return true
  })
  const graph = {
    nodes,
    edges: [...currentGraph.edges, ...staleEdges],
    diagnostics,
  }
  const documentedResults = documents.map((document) => ({
    ...document,
    diagnostics: diagnostics.filter(
      (diagnostic) => diagnostic.file === document.file && diagnostic.document === document.document,
    ),
  }))
  const valid = documentedResults.every((document) => document.valid) && !hasErrors(diagnostics)

  return {
    valid,
    resources: [...currentResources, ...staleResources],
    graph,
    diagnostics,
    documents: documentedResults,
  }
}

export function analyzeManifest(
  source: string,
  fileName = 'manifest.yaml',
  previousAnalysis?: AnalysisResult,
): AnalysisResult {
  return analyzeManifestSet([{ fileName, source }], previousAnalysis)
}
