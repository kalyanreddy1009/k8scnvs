// SPDX-License-Identifier: AGPL-3.0-only
import { memo, useContext } from 'react'
import type { Node, NodeProps } from '@xyflow/react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import type { ResourceNode } from '../core'
import { FarCard } from './FarCard'
import { ResourceCard } from './ResourceCard'
import { DiagramDetailContext } from './diagramDetail'

export interface ResourceNodeData extends Record<string, unknown> {
  resource: ResourceNode
  expanded?: boolean
  onToggleGroup?: () => void
}

export type CanvasNode = Node<ResourceNodeData, 'resource'>

export const ResourceNodeView = memo(function ResourceNodeView({ data, selected }: NodeProps<CanvasNode>) {
  const detail = useContext(DiagramDetailContext)
  const { resource } = data
  const expanded = data.expanded ?? false
  const podCount = resource.memberCount ?? 0
  const Chevron = expanded ? ChevronDown : ChevronRight
  if (detail === 'far') return <FarCard resource={resource} selected={selected} />
  return (
    <ResourceCard
      resource={resource}
      className={`${resource.provenance}${selected ? ' selected' : ''}`}
      // Declared is what the YAML says and the normal case, so only the exceptions are marked on screen.
      badge={<span className={resource.provenance === 'declared' ? 'visually-hidden' : `provenance-badge ${resource.provenance}`}>{resource.provenance}</span>}
      meta={resource.replicas !== undefined && ` · ${resource.replicas} ${resource.replicas === 1 ? 'replica' : 'replicas'}`}
    >
      {resource.kind === 'PodGroup' && (
        <button
          className="pod-group-toggle"
          type="button"
          aria-expanded={expanded}
          aria-label={`${expanded ? 'Collapse' : 'Expand'} ${podCount} expected Pods`}
          onClick={(event) => {
            event.stopPropagation()
            data.onToggleGroup?.()
          }}
          onKeyDown={(event) => event.stopPropagation()}
        >
          <Chevron size={14} aria-hidden="true" />
          {expanded ? 'Collapse' : 'Expand'} {podCount} Pods
        </button>
      )}
    </ResourceCard>
  )
})
