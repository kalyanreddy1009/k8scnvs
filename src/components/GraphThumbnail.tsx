// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useMemo, useState } from 'react'
import { analyzeManifestSet } from '../core'
import type { ManifestSource } from '../core'
import { runLayout } from '../workers/layoutClient'
import { NODE_WIDTH, nodeHeight } from './layoutModel'

const MARGIN = 24

/** A small, real drawing of what a set of manifests builds. Decorative: the text beside it says the same. */
export function GraphThumbnail({ files }: { files: ManifestSource[] }) {
  const graph = useMemo(() => analyzeManifestSet(files).graph, [files])
  const [positions, setPositions] = useState<Record<string, { x: number; y: number }> | null>(null)

  useEffect(() => {
    let current = true
    const job = runLayout({ nodes: graph.nodes, edges: graph.edges })
    job.promise.then((next) => { if (current) setPositions(next) }).catch(() => {
      // Without a layout the thumbnail stays empty; the example itself still opens.
    })
    return () => {
      current = false
      job.cancel()
    }
  }, [graph])

  if (!positions) return <span className="graph-thumbnail" aria-hidden="true" />
  const boxes = new Map(graph.nodes.flatMap((node) => {
    const position = positions[node.id]
    return position ? [[node.id, { ...position, height: nodeHeight(node), node }] as const] : []
  }))
  const width = Math.max(...[...boxes.values()].map((box) => box.x + NODE_WIDTH)) + MARGIN * 2
  const height = Math.max(...[...boxes.values()].map((box) => box.y + box.height)) + MARGIN * 2
  return (
    <span className="graph-thumbnail" aria-hidden="true">
      <svg viewBox={`${-MARGIN} ${-MARGIN} ${width} ${height}`} preserveAspectRatio="xMidYMid meet">
        {graph.edges.map((edge) => {
          const from = boxes.get(edge.source)
          const to = boxes.get(edge.target)
          if (!from || !to) return null
          const x1 = from.x + NODE_WIDTH / 2
          const y1 = from.y + from.height
          const x2 = to.x + NODE_WIDTH / 2
          const middle = (y1 + to.y) / 2
          return <path key={edge.id} className={edge.type} d={`M${x1} ${y1}C${x1} ${middle} ${x2} ${middle} ${x2} ${to.y}`} />
        })}
        {[...boxes.values()].map(({ node, x, y, height: boxHeight }) => (
          <rect key={node.id} className={`${node.category} ${node.provenance}`} x={x} y={y} width={NODE_WIDTH} height={boxHeight} rx="22" />
        ))}
      </svg>
    </span>
  )
}
