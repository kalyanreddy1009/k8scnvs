// SPDX-License-Identifier: AGPL-3.0-only
import { analyzeManifestSet } from '../core/analysis'
import { summarizeConfigurationChange } from '../core/changeSummary'
import type { ConfigurationChangeSummary } from '../core/changeSummary'
import type { AnalysisResult, ResourceNode, ResourceRelationship } from '../core/model'
import type { RenderedDocument } from './types'

export type RenderNodeStatus = 'added' | 'removed' | 'modified' | 'unchanged'
export type RenderEdgeStatus = 'added' | 'removed' | 'unchanged'

export interface RenderComparison {
  summary: ConfigurationChangeSummary
  nodes: Array<{ resource: ResourceNode; status: RenderNodeStatus }>
  edges: Array<{ relationship: ResourceRelationship; status: RenderEdgeStatus }>
}

export function analyzeRenderedDocuments(
  documents: RenderedDocument[],
  previousAnalysis?: AnalysisResult,
): AnalysisResult {
  return analyzeManifestSet(
    documents.map(({ fileName, source }) => ({ fileName, source })),
    previousAnalysis,
  )
}

export function buildRenderComparison(previous: AnalysisResult, next: AnalysisResult): RenderComparison {
  const summary = summarizeConfigurationChange(previous, next)
  const modifiedNodeIds = new Set(summary.modifiedNodeIds)
  const previousNodes = new Map(previous.graph.nodes.map((node) => [node.id, node]))
  const nextNodes = new Map(next.graph.nodes.map((node) => [node.id, node]))
  const nodes: RenderComparison['nodes'] = next.graph.nodes.map((resource) => ({
    resource,
    status: previousNodes.has(resource.id)
      ? modifiedNodeIds.has(resource.id) ? 'modified' : 'unchanged'
      : 'added',
  }))
  nodes.push(...previous.graph.nodes.flatMap((resource) =>
    nextNodes.has(resource.id) ? [] : [{ resource, status: 'removed' as const }]))

  const previousEdges = new Map(previous.graph.edges.map((edge) => [edge.id, edge]))
  const nextEdges = new Map(next.graph.edges.map((edge) => [edge.id, edge]))
  const edges: RenderComparison['edges'] = next.graph.edges.map((relationship) => ({
    relationship,
    status: previousEdges.has(relationship.id) ? 'unchanged' : 'added',
  }))
  edges.push(...previous.graph.edges.flatMap((relationship) =>
    nextEdges.has(relationship.id) ? [] : [{ relationship, status: 'removed' as const }]))

  return { summary, nodes, edges }
}
