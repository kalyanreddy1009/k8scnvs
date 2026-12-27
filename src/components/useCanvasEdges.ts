// SPDX-License-Identifier: AGPL-3.0-only
import { useMemo } from 'react'
import { MarkerType } from '@xyflow/react'
import type { RelationshipType, ResourceGraph } from '../core'
import { connectedPath } from '../core/connectedPath'
import { edgeLabelSlots } from './graphUtils'
import type { CanvasEdge } from './ResourceEdgeView'
import { kindLabel } from './resourceLabels'
import type { useArrivals } from './useGraphArrivals'

// More moving lights than this are slow and say nothing about the path.
const MAX_PATH_LIGHTS = 60

// The same tokens as the lines, so both themes follow without being told.
const LINE_COLORS: Partial<Record<RelationshipType, string>> = {
  selector: 'var(--selector-color)',
  unresolved: 'var(--error)',
}
const arrow = (color: string) => ({ type: MarkerType.ArrowClosed, width: 14, height: 14, color })
const PATH_ARROW = arrow('var(--selection)')

interface CanvasEdgeInputs {
  viewGraph: ResourceGraph
  collapsedIds: ReadonlySet<string>
  selectedNodeId: string | null
  selectedEdgeId: string | null
  selectEdge: (edgeId: string | null) => void
  highlightType: RelationshipType | 'all'
  arriving: ReturnType<typeof useArrivals>
}

export function useCanvasEdges({
  viewGraph,
  collapsedIds,
  selectedNodeId,
  selectedEdgeId,
  selectEdge,
  highlightType,
  arriving,
}: CanvasEdgeInputs) {
  const labelSlots = useMemo(() => edgeLabelSlots(viewGraph.edges), [viewGraph.edges])
  // The path of the chosen card. One card on its own is not a path.
  const path = useMemo(() => connectedPath(viewGraph.edges, selectedNodeId), [viewGraph.edges, selectedNodeId])
  const hasPath = path.nodes.size > 1
  const activePath = hasPath ? path : undefined
  const pathLights = path.edges.size <= MAX_PATH_LIGHTS
  const allEdges = useMemo<CanvasEdge[]>(() => {
    const names = new Map(viewGraph.nodes.map((node) => [node.id, `${kindLabel(node)} ${node.missing?.name ?? node.name}`]))
    return viewGraph.edges.flatMap((relationship) => {
      if (collapsedIds.has(relationship.source) || collapsedIds.has(relationship.target)) return []
      return [{
        id: relationship.id,
        source: relationship.source,
        target: relationship.target,
        type: 'resource',
        data: {
          relationship,
          labelSlot: labelSlots.get(relationship.id),
          highlightType: highlightType === 'all' ? undefined : highlightType,
          arrival: arriving.edges.get(relationship.id),
        },
        selected: relationship.id === selectedEdgeId,
        interactionWidth: 24,
        ariaLabel: `${names.get(relationship.source) ?? relationship.source} to ${names.get(relationship.target) ?? relationship.target}, ${relationship.type} relationship`,
        ariaRole: 'button',
        domAttributes: {
          tabIndex: 0,
          onKeyDown: (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              selectEdge(relationship.id)
            }
          },
        },
        markerEnd: arrow(LINE_COLORS[relationship.type] ?? 'var(--muted)'),
      }]
    })
  }, [viewGraph, collapsedIds, selectedEdgeId, labelSlots, selectEdge, highlightType, arriving])
  // Only the links on the path become new objects, so choosing a card in a large project does not redraw every link.
  const edges = useMemo(() => activePath
    ? allEdges.map((edge) => activePath.edges.has(edge.id)
      ? {
        ...edge,
        className: 'on-path',
        data: { ...edge.data!, pathOrder: activePath.edges.get(edge.id), pathLights },
        // An unresolved link keeps its error colour, line and arrow.
        ...(edge.data!.relationship.type !== 'unresolved' && { markerEnd: PATH_ARROW }),
      }
      : edge)
    : allEdges, [allEdges, activePath, pathLights])

  return { edges, hasPath, activePath }
}
