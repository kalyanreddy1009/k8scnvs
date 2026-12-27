// SPDX-License-Identifier: AGPL-3.0-only
import { createContext } from 'react'
import { Position, useViewportStore } from '@xyflow/react'
import type { NodeHandle } from '@xyflow/react'
import { NODE_WIDTH, nodeHeight } from './layoutModel'
import type { ResourceNode } from '../core'

/** Above this many cards the diagram draws only what is on screen. */
export const LARGE_DIAGRAM = 150
/** Below this zoom a full card's text cannot be read, so a card shows only its name, in large type. */
export const FAR_ZOOM = 0.42

export type DiagramDetail = 'full' | 'far'

export const DiagramDetailContext = createContext<DiagramDetail>('full')

/** How much a card can show at the diagram's current zoom. */
export function useDiagramDetail(): DiagramDetail {
  return useViewportStore((state) => state.transform[2] < FAR_ZOOM) ? 'far' : 'full'
}

// Where ResourceCard's two Handles sit: the target at the top centre, the source at the bottom centre.
// A handle is 7px square, and its centre is on the card's top or bottom edge inside the 1px border.
const HANDLE_SIZE = 7
const BORDER = 1

/** A card's connection points, for links to cards that are off screen or zoomed out and have none on the page. */
export function cardHandles(resource: ResourceNode): NodeHandle[] {
  const height = nodeHeight(resource)
  const centreX = NODE_WIDTH / 2 - HANDLE_SIZE / 2
  return [
    { id: null, x: centreX, y: BORDER - HANDLE_SIZE / 2, width: HANDLE_SIZE, height: HANDLE_SIZE, position: Position.Top, type: 'target' },
    { id: null, x: centreX, y: height - BORDER - HANDLE_SIZE / 2, width: HANDLE_SIZE, height: HANDLE_SIZE, position: Position.Bottom, type: 'source' },
  ]
}
