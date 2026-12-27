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

export const EDGE_LABEL_HEIGHT = 20

/** A diagram with fewer cards fits on screen, where the overview map would only cover some of them. */
export const MINIMAP_MIN_CARDS = 20

/**
 * Picks the edges that carry a label, and a free place above the target for each.
 * One resource often relates to many others in the same way, and saying so once is enough.
 */
export function edgeLabelSlots(relationships: ResourceRelationship[]): Map<string, number> {
  const groups = new Map<string, ResourceRelationship[]>()
  for (const relationship of relationships) {
    const key = `${relationship.source}|${relationship.label}`
    const group = groups.get(key)
    if (group) group.push(relationship)
    else groups.set(key, [relationship])
  }

  const slots = new Map<string, number>()
  const takenByTarget = new Map<string, number>()
  for (const group of groups.values()) {
    const { id, target } = group[Math.floor((group.length - 1) / 2)]!
    const slot = takenByTarget.get(target) ?? 0
    slots.set(id, slot)
    takenByTarget.set(target, slot + 1)
  }
  return slots
}

export function relationshipTypes(relationships: ResourceRelationship[]): ResourceRelationship['type'][] {
  return [...new Set(relationships.map((relationship) => relationship.type))].sort()
}

/** Cards added per frame. Small enough that a batch of the redesigned cards stays below the 100 ms task budget. */
const CARDS_PER_COMMIT = 40

export function initialLayoutCommitEnds(total: number): number[] {
  if (total <= 200) return []
  const ends: number[] = []
  for (let end = CARDS_PER_COMMIT; end < total; end += CARDS_PER_COMMIT) ends.push(end)
  if (ends.at(-1) !== total) ends.push(total)
  return ends
}

/** Computes a value once per object. Entries disappear together with their object. */
export function rememberByObject<K extends object, V>(compute: (key: K) => V): (key: K) => V {
  const known = new WeakMap<K, { value: V }>()
  return (key) => {
    const entry = known.get(key) ?? { value: compute(key) }
    known.set(key, entry)
    return entry.value
  }
}
