// SPDX-License-Identifier: AGPL-3.0-only
import { useId } from 'react'
import type { CSSProperties } from 'react'
import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath } from '@xyflow/react'
import type { Edge, EdgeProps } from '@xyflow/react'
import type { RelationshipType, ResourceRelationship } from '../core'
import { EDGE_LABEL_HEIGHT } from './graphUtils'

export interface ResourceEdgeData extends Record<string, unknown> {
  relationship: ResourceRelationship
  /** Which place above the target this edge's label takes. Edges without one show it when selected. */
  labelSlot?: number
  highlightType?: RelationshipType
  /** Set while a new link draws itself in: its place in the order of arrival. */
  arrival?: number
}

export type CanvasEdge = Edge<ResourceEdgeData, 'resource'>

const ARROW_CLEARANCE = 24
// Room around the two ends for the bends of the path and its arrow.
const MASK_MARGIN = 60

export function ResourceEdgeView({
  id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, selected, markerEnd,
}: EdgeProps<CanvasEdge>) {
  const maskId = `edge-draw-${useId().replace(/[^\w-]/g, '')}`
  if (!data) return null
  const { relationship, labelSlot, highlightType, arrival } = data
  const isArriving = arrival !== undefined
  const [path] = getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, borderRadius: 10 })
  const dimmed = highlightType !== undefined && highlightType !== relationship.type
  const state = `${relationship.type}${selected ? ' selected' : ''}${dimmed ? ' dimmed' : ''}`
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
        </g>
        {/* Hidden rather than removed while dimmed: putting it back would play it again. */}
        {isArriving && <path className={`edge-pulse${dimmed ? ' dimmed' : ''}`} d={path} pathLength={1} />}
      </g>
      {(labelSlot !== undefined || selected) && (
        <EdgeLabelRenderer>
          <span
            className={`resource-edge-label ${state}`}
            style={{ transform: `translate(-50%, -50%) translate(${targetX}px, ${labelY}px)` }}
          >
            {relationship.label}
          </span>
        </EdgeLabelRenderer>
      )}
    </>
  )
}
