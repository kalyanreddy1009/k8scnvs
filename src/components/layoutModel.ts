// SPDX-License-Identifier: AGPL-3.0-only
import type { ResourceNode } from '../core'

export const NODE_WIDTH = 248

// These mirror the card's CSS in styles/graph.css, because the layout runs before anything is drawn.
const HEAD_AND_PADDING = 88
const DETAIL_LINE = 20
const CONTAINER_LIST_GAP = 12
const POD_TOGGLE = 44

/** Kinds whose card says one more thing than name, namespace and replicas. */
export function hasDetailLine(resource: ResourceNode): boolean {
  return resource.kind === 'Service' || resource.observed !== undefined
}

export function nodeHeight(resource: ResourceNode): number {
  return HEAD_AND_PADDING
    + (hasDetailLine(resource) ? DETAIL_LINE : 0)
    + (resource.containers.length > 0 ? CONTAINER_LIST_GAP + resource.containers.length * DETAIL_LINE : 0)
    + (resource.kind === 'PodGroup' ? POD_TOGGLE : 0)
}
