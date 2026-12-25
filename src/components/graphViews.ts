// SPDX-License-Identifier: AGPL-3.0-only
import type { ResourceGraph, ResourceNode } from '../core'

import type { GraphViewMode } from '../core/viewModes'
import { kindLabel } from './resourceLabels'
export type { GraphViewMode } from '../core/viewModes'

export const GRAPH_VIEW_MODES: Array<{ id: GraphViewMode; label: string }> = [
  { id: 'application', label: 'Application architecture' },
  { id: 'network', label: 'Network flow' },
  { id: 'workload', label: 'Workload hierarchy' },
  { id: 'cluster', label: 'Cluster infrastructure' },
  { id: 'storage', label: 'Storage architecture' },
  { id: 'security', label: 'Security relationships' },
  { id: 'namespace', label: 'Namespace view' },
]

function isNetwork(node: ResourceNode): boolean {
  return node.category === 'network'
}

function isSecurity(node: ResourceNode): boolean {
  return node.category === 'security' || node.category === 'configuration'
}

function anchors(mode: GraphViewMode, source: ResourceNode, target: ResourceNode): boolean {
  switch (mode) {
    case 'application':
    case 'namespace':
      return true
    case 'network':
      return isNetwork(source) || isNetwork(target)
    case 'workload':
      return source.category === 'workload' && target.category === 'workload'
    case 'cluster':
      return source.scope === 'cluster' || target.scope === 'cluster'
    case 'storage':
      return source.category === 'storage' || target.category === 'storage'
    case 'security':
      return isSecurity(source) || isSecurity(target)
  }
}

function matchesQuery(node: ResourceNode, query: string): boolean {
  if (!query) return true
  // A missing resource is found by its real kind, and its old internal kind stays searchable too.
  const text = `${kindLabel(node)} ${node.missing?.name ?? node.name} ${node.kind} ${node.name} ${node.namespace} ${Object.entries(node.labels).flat().join(' ')}`.toLocaleLowerCase()
  return text.includes(query)
}

export function filterGraphByView(graph: ResourceGraph, mode: GraphViewMode, queryText = ''): ResourceGraph {
  const query = queryText.trim().toLocaleLowerCase()
  const byId = new Map(graph.nodes.map((node) => [node.id, node]))
  const edges = graph.edges.filter((edge) => {
    const source = byId.get(edge.source)
    const target = byId.get(edge.target)
    return source && target && anchors(mode, source, target)
  })
  const ids = new Set(edges.flatMap((edge) => [edge.source, edge.target]))
  for (const node of graph.nodes) {
    if (mode === 'workload' && node.category === 'workload' || mode === 'network' && isNetwork(node) ||
      mode === 'storage' && node.category === 'storage' || mode === 'security' && isSecurity(node) ||
      mode === 'cluster' && node.scope === 'cluster') {
      ids.add(node.id)
    }
  }
  const nodes = graph.nodes.filter((node) =>
    (mode === 'application' || mode === 'namespace' || ids.has(node.id)) && matchesQuery(node, query))
  const visibleIds = new Set(nodes.map((node) => node.id))
  return {
    nodes,
    edges: edges.filter((edge) => visibleIds.has(edge.source) && visibleIds.has(edge.target)),
    diagnostics: graph.diagnostics,
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function boundaryGroups(nodes: ResourceNode[], mode: 'namespace' | 'cluster'): Map<string, ResourceNode[]> {
  const groups = new Map<string, ResourceNode[]>()
  for (const node of nodes) {
    let key: string
    if (mode === 'namespace') {
      key = node.scope === 'cluster' ? 'Cluster scope' : node.scope === 'unknown' ? 'Scope unknown' : node.namespace || 'Scope unknown'
    } else if (mode === 'cluster' && node.kind === 'Node') {
      key = node.name
    } else if (isRecord(node.raw?.spec) && typeof node.raw.spec.nodeName === 'string' && node.raw.spec.nodeName !== '') {
      key = node.raw.spec.nodeName
    } else {
      const expectedNode = / · ([^·]+) · expected Pod$/.exec(node.name)
      key = expectedNode?.[1] ?? (node.scope === 'cluster' ? 'Cluster scope' : 'Unassigned')
    }
    const group = groups.get(key) ?? []
    group.push(node)
    groups.set(key, group)
  }
  return groups
}
