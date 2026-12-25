// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactNode } from 'react'
import { Handle, Position } from '@xyflow/react'
import type { ResourceNode } from '../core'
import { categoryIcons } from './resourceCategories'
import { kindLabel, placeLabel, serviceSummary } from './resourceLabels'
import { ResourceName } from './ResourceName'

interface ResourceCardProps {
  resource: ResourceNode
  className?: string
  /** Where the resource stands, such as "expected" or "added". Shown as text, never by colour alone. */
  badge?: ReactNode
  /** Follows the namespace on the second line. */
  meta?: ReactNode
  /** Replaces the line that says what a Service does. */
  detail?: string | null
  label?: string
  'data-drift-status'?: string
  children?: ReactNode
}

/** The one way a resource is drawn, on every canvas in the app. Its height is computed in layoutModel.ts. */
export function ResourceCard({
  resource, className = '', badge, meta, detail = serviceSummary(resource), label, children, 'data-drift-status': driftStatus,
}: ResourceCardProps) {
  const Icon = categoryIcons[resource.category]
  const name = resource.missing?.name ?? resource.name
  return (
    <div className={`resource-node ${resource.category}${resource.missing ? ' missing' : ''} ${className}`} aria-label={label} data-drift-status={driftStatus}>
      <Handle className="resource-handle" type="target" position={Position.Top} isConnectable={false} />
      <Handle className="resource-handle" type="source" position={Position.Bottom} isConnectable={false} />
      <div className="resource-node-heading">
        <span className="resource-tile"><Icon size={18} strokeWidth={1.8} aria-hidden="true" /></span>
        <div className="resource-node-title">
          <span className="resource-kind">{kindLabel(resource)}</span>
          {badge}
          <div className="resource-node-name" title={name}><ResourceName name={name} /></div>
        </div>
      </div>
      <div className="resource-node-meta">{placeLabel(resource)}{meta}</div>
      {detail && <div className="resource-node-detail" title={detail}>{detail}</div>}
      {resource.containers.length > 0 && (
        <ul className="node-container-list" aria-label="Containers">
          {resource.containers.map((container, index) => (
            <li key={`${container.name}-${index}`} title={container.image}>
              <span>{container.name || 'unnamed'}</span>
              <span>{container.image}</span>
            </li>
          ))}
        </ul>
      )}
      {children}
    </div>
  )
}
