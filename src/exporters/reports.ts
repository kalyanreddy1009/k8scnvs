// SPDX-License-Identifier: AGPL-3.0-only
import { sourceMayContainSecret } from '../persistence/secrets'
import type { StoredProject } from '../persistence/projectRepository'
import { selectDisplayedGraph } from '../store/workspace'
import type { useWorkspaceStore } from '../store/workspace'
import type { LearningProgressRecord } from '../learning/types'

type WorkspaceSnapshot = ReturnType<typeof useWorkspaceStore.getState>

function metadata(state: WorkspaceSnapshot, exportedAt: string) {
  const variant = state.variants.find((candidate) => candidate.id === state.activeVariantId)
  return {
    projectId: state.projectId,
    projectName: state.projectName,
    variantId: state.activeVariantId,
    variantName: variant?.name ?? state.activeVariantId,
    viewMode: state.viewMode,
    exportedAt,
    stale: state.currentAnalysis !== null && !state.currentAnalysis.valid && state.lastValidAnalysis !== null,
  }
}

export function createInventoryReport(state: WorkspaceSnapshot, exportedAt = new Date().toISOString()) {
  return {
    format: 'k8scnvs-inventory-v1' as const,
    metadata: metadata(state, exportedAt),
    resources: (state.lastValidAnalysis?.resources ?? []).map((resource) => ({
      id: resource.id,
      apiVersion: resource.apiVersion,
      kind: resource.kind,
      name: resource.name,
      namespace: resource.namespace,
      scope: resource.scope,
      provenance: resource.provenance,
      labels: { ...resource.labels },
      source: { ...resource.source },
      ...(resource.nameIsPlaceholder !== undefined ? { nameIsPlaceholder: resource.nameIsPlaceholder } : {}),
      ...(resource.stale !== undefined ? { stale: resource.stale } : {}),
    })),
  }
}

export function createRelationshipReport(state: WorkspaceSnapshot, exportedAt = new Date().toISOString()) {
  const graph = selectDisplayedGraph(state)
  if (graph.nodes.some((node) => node.provenance === 'simulated')) {
    throw new Error('Simulated graphs cannot be exported as project architecture.')
  }
  return {
    format: 'k8scnvs-relationships-v1' as const,
    metadata: metadata(state, exportedAt),
    nodes: graph.nodes.map((node) => ({
      id: node.id,
      kind: node.kind,
      name: node.name,
      namespace: node.namespace,
      scope: node.scope,
      category: node.category,
      provenance: node.provenance,
      synthetic: node.synthetic,
    })),
    relationships: graph.edges.map((edge) => ({ ...edge })),
  }
}

export function createLearningProgressReport(
  state: WorkspaceSnapshot,
  progress: LearningProgressRecord,
  exportedAt = new Date().toISOString(),
) {
  return {
    format: 'k8scnvs-learning-v1' as const,
    metadata: metadata(state, exportedAt),
    progress,
  }
}

export function projectContainsSecrets(project: StoredProject): boolean {
  return project.variants.some((variant) => variant.files.some((file) =>
    (file.source !== undefined && sourceMayContainSecret(file.source)) ||
    (file.savedSource !== undefined && sourceMayContainSecret(file.savedSource))))
}
