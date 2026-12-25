// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react'
import type { ResourceNode } from '../core'
import type { LayoutJobInput } from '../workers/layoutEngine'
import { runLayout } from '../workers/layoutClient'
import { NODE_WIDTH, nodeHeight } from './layoutModel'

export type Positions = Record<string, { x: number; y: number }>

const GAP = 40

/** Plain rows, for the rare case where the layout engine fails. Every card stays readable. */
export function gridPositions(nodes: readonly ResourceNode[]): Positions {
  const columns = Math.max(1, Math.ceil(Math.sqrt(nodes.length)))
  const rowHeight = Math.max(0, ...nodes.map(nodeHeight)) + GAP
  return Object.fromEntries(nodes.map((node, index) => [node.id, {
    x: (index % columns) * (NODE_WIDTH + GAP),
    y: Math.floor(index / columns) * rowHeight,
  }]))
}

/** Lays out a diagram that people read but do not rearrange. Null until the first layout is ready. */
export function useStaticLayout(nodes: readonly ResourceNode[], edges: LayoutJobInput['edges']): Positions | null {
  const [positions, setPositions] = useState<Positions | null>(null)
  useEffect(() => {
    let superseded = false
    const job = runLayout({ nodes: [...nodes], edges })
    void job.promise
      .then((next) => { if (!superseded) setPositions(next) })
      .catch(() => { if (!superseded) setPositions(gridPositions(nodes)) })
    return () => {
      superseded = true
      job.cancel()
    }
  }, [nodes, edges])
  return positions
}
