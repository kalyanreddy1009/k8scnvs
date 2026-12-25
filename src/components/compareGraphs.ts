// SPDX-License-Identifier: AGPL-3.0-only
import type { ResourceGraph, ResourceNode } from '../core'
import type { RenderComparison, RenderNodeStatus } from '../rendering/compare'

export interface GraphComparison {
  nodes: Array<RenderComparison['nodes'][number] & { note?: string }>
  edges: RenderComparison['edges']
}

const memberIds = (node: ResourceNode) => (node.members ?? []).map((member) => member.id).sort()

// Provenance and raw YAML are left out: simulating rewrites both without changing what the graph shows.
function visibleFields(node: ResourceNode): string {
  return JSON.stringify([
    node.kind, node.name, node.namespace, node.replicas, node.memberCount, memberIds(node),
    node.containers.map(({ name, image, ports }) => [name, image, ports.map((port) => port.containerPort)]),
    Object.entries(node.labels).sort(([a], [b]) => a.localeCompare(b)),
  ])
}

function changeNote(before: ResourceNode, after: ResourceNode): string | undefined {
  if (before.replicas !== after.replicas) return `Replicas ${before.replicas ?? 'unset'} → ${after.replicas ?? 'unset'}`
  if (before.memberCount !== after.memberCount) return `Pods ${before.memberCount ?? 0} → ${after.memberCount ?? 0}`
  if (memberIds(before).join() !== memberIds(after).join()) return 'Pods replaced'
  return undefined
}

/** Compares the analysed graph with a simulated one by node and edge id. Observed state is never part of either. */
export function compareGraphs(before: ResourceGraph, after: ResourceGraph): GraphComparison {
  const observed = new Set(before.nodes.filter((node) => node.provenance === 'observed').map((node) => node.id))
  const beforeNodes = new Map(before.nodes.filter((node) => !observed.has(node.id)).map((node) => [node.id, {
    ...node, members: node.members?.filter((member) => member.provenance !== 'observed'),
  }]))
  const afterNodeIds = new Set(after.nodes.map((node) => node.id))
  const nodes: GraphComparison['nodes'] = after.nodes.map((resource) => {
    const previous = beforeNodes.get(resource.id)
    let status: RenderNodeStatus = 'added'
    if (previous) status = visibleFields(previous) === visibleFields(resource) ? 'unchanged' : 'modified'
    const note = previous && status === 'modified' ? changeNote(previous, resource) : undefined
    return { resource, status, note }
  })
  for (const resource of beforeNodes.values()) {
    if (!afterNodeIds.has(resource.id)) nodes.push({ resource, status: 'removed' })
  }

  const beforeEdges = before.edges.filter((edge) =>
    edge.type !== 'observed' && !observed.has(edge.source) && !observed.has(edge.target))
  const beforeEdgeIds = new Set(beforeEdges.map((edge) => edge.id))
  const afterEdgeIds = new Set(after.edges.map((edge) => edge.id))
  const edges: GraphComparison['edges'] = after.edges.map((relationship) => ({
    relationship, status: beforeEdgeIds.has(relationship.id) ? 'unchanged' : 'added',
  }))
  // Removed edges come last so their dashes stay visible over a replacement drawn along the same path.
  for (const relationship of beforeEdges) {
    if (!afterEdgeIds.has(relationship.id)) edges.push({ relationship, status: 'removed' })
  }
  return { nodes, edges }
}
