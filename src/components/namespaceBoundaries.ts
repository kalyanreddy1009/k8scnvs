// SPDX-License-Identifier: AGPL-3.0-only
import { useMemo } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import type { ResourceNode as CoreResourceNode, ResourceGraph } from '../core'
import { boundaryGroups } from './graphViews'
import type { GraphViewMode } from './graphViews'
import { NODE_WIDTH, nodeHeight } from './layoutModel'
import type { CanvasNode } from './ResourceNodeView'

export interface NamespaceBoundaryData extends Record<string, unknown> {
  label: string
  collapsed: boolean
  onToggle: () => void
}

export interface BoundaryProjection {
  id: string
  position: { x: number; y: number }
  width: number
  height: number
  data: NamespaceBoundaryData
}

export function boundaryKey(mode: 'namespace' | 'cluster', label: string): string {
  return `${mode}:${label}`
}

export function collapsedResourceIds(
  resources: CoreResourceNode[],
  mode: GraphViewMode,
  collapsed: ReadonlySet<string>,
): Set<string> {
  const ids = new Set<string>()
  if (mode !== 'namespace' && mode !== 'cluster') return ids
  for (const [label, nodes] of boundaryGroups(resources, mode)) {
    if (collapsed.has(boundaryKey(mode, label))) for (const node of nodes) ids.add(node.id)
  }
  return ids
}

interface BoundariesInputs {
  viewGraph: ResourceGraph
  nodes: CanvasNode[]
  viewMode: GraphViewMode
  collapsedBoundaries: ReadonlySet<string>
  setCollapsedBoundaries: Dispatch<SetStateAction<ReadonlySet<string>>>
}

export function useBoundaries({
  viewGraph,
  nodes,
  viewMode,
  collapsedBoundaries,
  setCollapsedBoundaries,
}: BoundariesInputs) {
  const collapsedIds = useMemo(
    () => collapsedResourceIds(viewGraph.nodes, viewMode, collapsedBoundaries),
    [viewGraph.nodes, viewMode, collapsedBoundaries],
  )
  const boundaries = useMemo<BoundaryProjection[]>(() => {
    if (viewMode !== 'namespace' && viewMode !== 'cluster') return []
    const positioned = new Map(nodes.map((node) => [node.id, node]))
    const result: BoundaryProjection[] = []
    for (const [label, members] of boundaryGroups(viewGraph.nodes, viewMode)) {
      const positions = members.flatMap((member) => {
        const positionedNode = positioned.get(member.id)
        return positionedNode ? [{ ...positionedNode.position, height: nodeHeight(member) }] : []
      })
      if (positions.length === 0) continue
      const minX = Math.min(...positions.map((position) => position.x))
      const minY = Math.min(...positions.map((position) => position.y))
      const maxX = Math.max(...positions.map((position) => position.x))
      const maxY = Math.max(...positions.map((position) => position.y + position.height))
      const key = boundaryKey(viewMode, label)
      result.push({
        id: `boundary-${label}`,
        position: { x: minX - 18, y: minY - 32 },
        width: maxX - minX + NODE_WIDTH + 36,
        height: maxY - minY + 48,
        data: {
          label,
          collapsed: collapsedBoundaries.has(key),
          onToggle: () => setCollapsedBoundaries((current) => {
            const next = new Set(current)
            if (next.has(key)) next.delete(key)
            else next.add(key)
            return next
          }),
        },
      })
    }
    return result
  }, [viewGraph.nodes, nodes, viewMode, collapsedBoundaries, setCollapsedBoundaries])
  return { boundaries, collapsedIds }
}
