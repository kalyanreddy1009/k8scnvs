import { buildResourceGraph } from './graph'

import { hasErrors } from './model'

import { parseManifest } from './parser'

import type { AnalysisResult, Diagnostic, DocumentAnalysis, NormalizedResource, ResourceNode } from './model'

export function analyzeManifest(
  source: string,
  fileName?: string,
  previousAnalysis?: AnalysisResult,
): AnalysisResult {
  const parsed = parseManifest(source, fileName)
  const hasGlobalError = parsed.diagnostics.some(
    (diagnostic) => diagnostic.severity === 'error' && diagnostic.document === undefined,
  )
  const invalidDocuments = new Set<number>()
  if (hasGlobalError) {
    for (let index = 0; index < parsed.documentCount; index += 1) invalidDocuments.add(index)
  } else {
    for (const diagnostic of parsed.diagnostics) {
      if (diagnostic.severity === 'error' && diagnostic.document !== undefined) {
        invalidDocuments.add(diagnostic.document)
      }
    }
  }

  let currentResources = parsed.resources.filter((resource) => !invalidDocuments.has(resource.source.document))
  let currentGraph = buildResourceGraph(currentResources, parsed.diagnostics)
  const initialInvalidCount = invalidDocuments.size
  for (const diagnostic of currentGraph.diagnostics) {
    if (diagnostic.severity === 'error' && diagnostic.document !== undefined) {
      invalidDocuments.add(diagnostic.document)
    }
  }
  if (invalidDocuments.size !== initialInvalidCount) {
    currentResources = parsed.resources.filter((resource) => !invalidDocuments.has(resource.source.document))
    currentGraph = buildResourceGraph(currentResources, currentGraph.diagnostics)
  }

  const documents: DocumentAnalysis[] = []
  const staleResources: NormalizedResource[] = []
  const staleNodes: ResourceNode[] = []
  for (let document = 0; document < parsed.documentCount; document += 1) {
    if (!invalidDocuments.has(document)) {
      documents.push({
        document,
        valid: true,
        stale: false,
        resourceIds: currentResources.filter((resource) => resource.source.document === document).map((resource) => resource.id),
        diagnostics: [],
      })
      continue
    }

    const previousDocument = previousAnalysis?.documents.find((candidate) => candidate.document === document)
    const canRestore = previousAnalysis && previousDocument && (previousDocument.valid || previousDocument.stale)
    if (canRestore) {
      staleResources.push(...previousAnalysis.resources
        .filter((resource) => resource.source.document === document)
        .map((resource) => ({ ...resource, stale: true })))
      staleNodes.push(...previousAnalysis.graph.nodes
        .filter((node) => node.source?.document === document)
        .map((node) => ({ ...node, stale: true })))
      documents.push({
        document,
        valid: false,
        stale: true,
        resourceIds: previousDocument.resourceIds,
        diagnostics: [],
      })
    } else {
      documents.push({ document, valid: false, stale: false, resourceIds: [], diagnostics: [] })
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
    return [{
      id: document.stale ? `document-stale-${document.document}` : `document-no-valid-${document.document}`,
      severity: 'info',
      message: document.stale
        ? `Document ${document.document + 1} is invalid; showing its last valid configuration.`
        : `Document ${document.document + 1} has no valid configuration yet.`,
      document: document.document,
      file: fileName,
    }]
  })
  const diagnostics = [...currentGraph.diagnostics, ...supplementalDiagnostics]
    .filter((diagnostic, index, all) => all.findIndex((candidate) => candidate.id === diagnostic.id) === index)
  const graph = {
    nodes,
    edges: [...currentGraph.edges, ...staleEdges],
    diagnostics,
  }
  const documentedResults = documents.map((document) => ({
    ...document,
    diagnostics: diagnostics.filter((diagnostic) => diagnostic.document === document.document),
  }))
  const valid = !hasGlobalError && documentedResults.every((document) => document.valid) && !hasErrors(diagnostics)

  return {
    valid,
    resources: [...currentResources, ...staleResources],
    graph,
    diagnostics,
    documents: documentedResults,
  }
}
