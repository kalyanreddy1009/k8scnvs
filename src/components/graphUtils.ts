// SPDX-License-Identifier: AGPL-3.0-only
import type { ResourceNode, ResourceRelationship } from '../core'

export interface PreviousNodePosition {
  id: string
  position: { x: number; y: number }
}

export interface GraphLayoutPlan {
  fullLayout: boolean
  newResourceIds: string[]
  positions: Map<string, { x: number; y: number }>
}

export function planGraphLayout(
  previous: PreviousNodePosition[],
  resources: ResourceNode[],
  fullLayout: boolean,
): GraphLayoutPlan {
  if (fullLayout) {
    return {
      fullLayout: true,
      newResourceIds: resources.map((resource) => resource.id),
      positions: new Map(),
    }
  }

  const resourceIds = new Set(resources.map((resource) => resource.id))
  const previousIds = new Set(previous.map((node) => node.id))
  return {
    fullLayout: false,
    newResourceIds: resources.filter((resource) => !previousIds.has(resource.id)).map((resource) => resource.id),
    positions: new Map(
      previous
        .filter((node) => resourceIds.has(node.id))
        .map((node) => [node.id, { ...node.position }]),
    ),
  }
}

export function mergeGraphLayouts(
  saved: Record<string, { x: number; y: number }>,
  laidOut: Record<string, { x: number; y: number }>,
): Record<string, { x: number; y: number }> {
  return { ...saved, ...laidOut }
}

/** Positions the user dragged while a layout was pending win over that layout's result. */
export function applyDraggedPositions<T extends { id: string; position: { x: number; y: number } }>(
  nodes: T[],
  dragged: ReadonlyMap<string, { x: number; y: number }>,
): T[] {
  return nodes.map((node) => {
    const position = dragged.get(node.id)
    return position ? { ...node, position: { ...position } } : node
  })
}

export function orderResourceNodes(resources: ResourceNode[]): ResourceNode[] {
  return resources
    .map((resource, index) => ({ resource, index }))
    .sort((left, right) => {
      const leftMatch = /expected Pod (\d+)$/.exec(left.resource.name)
      const rightMatch = /expected Pod (\d+)$/.exec(right.resource.name)
      if (leftMatch && rightMatch) return Number(leftMatch[1]) - Number(rightMatch[1])
      return left.index - right.index
    })
    .map(({ resource }) => resource)
}

export function edgeLabelOffsets(relationships: ResourceRelationship[]): Map<string, number> {
  const groups = new Map<string, ResourceRelationship[]>()
  for (const relationship of relationships) {
    const key = `${relationship.source}|${relationship.type}`
    groups.set(key, [...(groups.get(key) ?? []), relationship])
  }

  const offsets = new Map<string, number>()
  for (const group of groups.values()) {
    for (const [index, relationship] of group.entries()) {
      offsets.set(relationship.id, (index - (group.length - 1) / 2) * 22)
    }
  }
  return offsets
}

export function relationshipTypes(relationships: ResourceRelationship[]): ResourceRelationship['type'][] {
  return [...new Set(relationships.map((relationship) => relationship.type))].sort()
}

export function initialLayoutCommitEnds(total: number): number[] {
  if (total <= 200) return []
  const ends: number[] = []
  for (let end = 50; end < total; end += 50) ends.push(end)
  if (ends.at(-1) !== total) ends.push(total)
  return ends
}
