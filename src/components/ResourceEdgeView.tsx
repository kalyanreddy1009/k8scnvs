// SPDX-License-Identifier: AGPL-3.0-only
import { useContext, useId } from 'react'
import type { CSSProperties } from 'react'
import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath } from '@xyflow/react'
import type { Edge, EdgeProps } from '@xyflow/react'
import type { RelationshipType, ResourceRelationship } from '../core'
import { EDGE_LABEL_HEIGHT } from './graphUtils'
import { DiagramDetailContext } from './diagramDetail'

export interface ResourceEdgeData extends Record<string, unknown> {
  relationship: ResourceRelationship
  /** Which place above the target this edge's label takes. Edges without one show it when selected. */
  labelSlot?: number
  highlightType?: RelationshipType
  /** Set while a new link draws itself in: its place in the order of arrival. */
  arrival?: number
  /** Set on links of the chosen card's path: their place in the order the path runs. */
  pathOrder?: number
  /** False when the path has too many links to light them all. */
  pathLights?: boolean
}

export type CanvasEdge = Edge<ResourceEdgeData, 'resource'>

/** In diagram units: about 24 px on screen at the zoom where this view starts. */
const FAR_LINK_PRESS_WIDTH = 60
const ARROW_CLEARANCE = 24
// Room around the two ends for the bends of the path and its arrow.
const MASK_MARGIN = 60

export function ResourceEdgeView({
  id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, selected, markerEnd,
}: EdgeProps<CanvasEdge>) {
  const maskId = `edge-draw-${useId().replace(/[^\w-]/g, '')}`
  const detail = useContext(DiagramDetailContext)
  if (!data) return null
  const { relationship, labelSlot, highlightType, arrival, pathOrder, pathLights } = data
  const isArriving = arrival !== undefined
  const [path] = getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, borderRadius: 10 })
  const dimmed = highlightType !== undefined && highlightType !== relationship.type
  const state = `${relationship.type}${selected ? ' selected' : ''}${dimmed ? ' dimmed' : ''}`
  if (detail === 'far') {
    // Zoomed out, a link is one line with a wide area to press: no arrow, label or animation.
    return <BaseEdge id={id} path={path} interactionWidth={FAR_LINK_PRESS_WIDTH} className={`resource-edge ${state}`} />
  }
  const labelY = targetY - ARROW_CLEARANCE - (labelSlot ?? 0) * EDGE_LABEL_HEIGHT

  return (
    <>
      <g
        className={isArriving ? 'edge-arrival' : undefined}
        style={isArriving ? { '--order': arrival } as CSSProperties : undefined}
      >
        {isArriving && (
          // A mask reveals the line, so the dashes that say what kind of link it is stay as they are.
          <mask
            id={maskId}
            maskUnits="userSpaceOnUse"
            x={Math.min(sourceX, targetX) - MASK_MARGIN}
            y={Math.min(sourceY, targetY) - MASK_MARGIN}
            width={Math.abs(targetX - sourceX) + MASK_MARGIN * 2}
            height={Math.abs(targetY - sourceY) + MASK_MARGIN * 2}
          >
            <path className="edge-draw" d={path} pathLength={1} />
          </mask>
        )}
        <g mask={isArriving ? `url(#${maskId})` : undefined}>
          <BaseEdge id={id} path={path} markerEnd={markerEnd} className={`resource-edge ${state}`} />
          {pathOrder !== undefined && pathLights && (
            <path className="edge-flow" d={path} pathLength={1} style={{ '--path-order': pathOrder } as CSSProperties} aria-hidden="true" />
          )}
        </g>
        {/* Hidden rather than removed while dimmed: putting it back would play it again. */}
        {isArriving && <path className={`edge-pulse${dimmed ? ' dimmed' : ''}`} d={path} pathLength={1} />}
      </g>
      {(labelSlot !== undefined || selected) && (
        <EdgeLabelRenderer>
          <span
            className={`resource-edge-label ${state}${pathOrder !== undefined ? ' on-path' : ''}`}
            style={{ transform: `translate(-50%, -50%) translate(${targetX}px, ${labelY}px)` }}
          >
            {relationship.label}
          </span>
        </EdgeLabelRenderer>
      )}
    </>
  )
}
