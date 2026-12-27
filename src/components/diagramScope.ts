// SPDX-License-Identifier: AGPL-3.0-only
import type { ResourceGraph } from '../core'
import type { LayoutPositions } from '../store/workspace'

export type DiagramScope = { kind: 'map' } | { kind: 'place'; namespace: string } | { kind: 'all' }

/** Above this many resources the diagram opens on the project map instead of every card. */
export const MAP_THRESHOLD = 200

const PLACE_PREFIX = 'place:'

/** The project is big enough for a map, and has more than one namespace to put on it. */
export function hasProjectMap(graph: ResourceGraph): boolean {
  if (graph.nodes.length <= MAP_THRESHOLD) return false
  const first = graph.nodes[0]?.namespace
  return graph.nodes.some((node) => node.namespace !== first)
}

/** The namespace's resources, plus every resource one link away from them, in the project's order. */
export function graphOfPlace(graph: ResourceGraph, namespace: string): ResourceGraph {
  const inPlace = new Set(graph.nodes.filter((node) => node.namespace === namespace).map((node) => node.id))
  const shown = new Set(inPlace)
  const edges = graph.edges.filter((edge) => {
    const touches = inPlace.has(edge.source) || inPlace.has(edge.target)
    if (touches) {
      shown.add(edge.source)
      shown.add(edge.target)
    }
    return touches
  })
  return {
    nodes: graph.nodes.filter((node) => shown.has(node.id)),
    edges,
    diagnostics: graph.diagnostics,
  }
}

function placePrefix(namespace: string): string {
  return `${PLACE_PREFIX}${namespace}/`
}

/** The positions one namespace keeps in the project's layout, keyed by resource id. */
export function layoutOfPlace(layout: LayoutPositions, namespace: string): LayoutPositions {
  const prefix = placePrefix(namespace)
  const positions: LayoutPositions = {}
  for (const [key, position] of Object.entries(layout)) {
    if (key.startsWith(prefix)) positions[key.slice(prefix.length)] = position
  }
  return positions
}

/** A new project layout in which this namespace's positions are replaced and every other entry is kept. */
export function withPlaceLayout(layout: LayoutPositions, namespace: string, positions: LayoutPositions): LayoutPositions {
  const prefix = placePrefix(namespace)
  const next: LayoutPositions = {}
  for (const [key, position] of Object.entries(layout)) {
    if (!key.startsWith(prefix)) next[key] = position
  }
  for (const [resourceId, position] of Object.entries(positions)) {
    next[`${prefix}${resourceId}`] = position
  }
  return next
}
