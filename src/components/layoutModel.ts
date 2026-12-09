// SPDX-License-Identifier: AGPL-3.0-only
import type { ResourceNode } from '../core'

export const NODE_WIDTH = 248

export function nodeHeight(resource: ResourceNode): number {
  const containerHeight = resource.containers.length > 0
    ? 24 + resource.containers.length * 20
    : 0
  return 116 + containerHeight
}
