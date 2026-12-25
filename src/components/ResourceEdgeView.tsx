// SPDX-License-Identifier: AGPL-3.0-only
import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath } from '@xyflow/react'
import type { Edge, EdgeProps } from '@xyflow/react'
import type { RelationshipType, ResourceRelationship } from '../core'
import { EDGE_LABEL_HEIGHT } from './graphUtils'

export interface ResourceEdgeData extends Record<string, unknown> {
  relationship: ResourceRelationship
  /** Which place above the target this edge's label takes. Edges without one show it when selected. */
  labelSlot?: number
  highlightType?: RelationshipType
}

export type CanvasEdge = Edge<ResourceEdgeData, 'resource'>

const ARROW_CLEARANCE = 24

export function ResourceEdgeView({
  id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, selected, markerEnd,
}: EdgeProps<CanvasEdge>) {
  if (!data) return null
  const { relationship, labelSlot, highlightType } = data
  const [path] = getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, borderRadius: 10 })
  const dimmed = highlightType !== undefined && highlightType !== relationship.type
  const state = `${relationship.type}${selected ? ' selected' : ''}${dimmed ? ' dimmed' : ''}`
  const labelY = targetY - ARROW_CLEARANCE - (labelSlot ?? 0) * EDGE_LABEL_HEIGHT

  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} className={`resource-edge ${state}`} />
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
