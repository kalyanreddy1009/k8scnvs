// SPDX-License-Identifier: AGPL-3.0-only
import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath } from '@xyflow/react'
import type { Edge, EdgeProps } from '@xyflow/react'
import type { RenderNodeStatus } from '../rendering/compare'
import { EDGE_LABEL_HEIGHT } from './graphUtils'

export interface ComparisonEdgeData extends Record<string, unknown> {
  label: string
  status: RenderNodeStatus
  /** Which place above the target this edge's label takes. Edges without one show no label. */
  labelSlot?: number
  inFocus: boolean
}

export type ComparisonEdge = Edge<ComparisonEdgeData, 'comparison'>

const ARROW_CLEARANCE = 24

export function ComparisonEdgeView({
  id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, markerEnd,
}: EdgeProps<ComparisonEdge>) {
  if (!data) return null
  const { label, status, labelSlot, inFocus } = data
  const [path] = getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition })
  const labelY = targetY - ARROW_CLEARANCE - (labelSlot ?? 0) * EDGE_LABEL_HEIGHT

  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} />
      {labelSlot !== undefined && (
        <EdgeLabelRenderer>
          <span
            className={`resource-edge-label render-diff-label ${status}${inFocus ? ' in-focus' : ''}`}
            style={{ transform: `translate(-50%, -50%) translate(${targetX}px, ${labelY}px)` }}
          >
            {label}
          </span>
        </EdgeLabelRenderer>
      )}
    </>
  )
}
