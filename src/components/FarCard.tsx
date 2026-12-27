// SPDX-License-Identifier: AGPL-3.0-only
import { Handle, Position } from '@xyflow/react'
import { TriangleAlert } from 'lucide-react'
import type { ResourceNode } from '../core'
import { categoryIcons } from './resourceCategories'
import { kindLabel, placeLabel } from './resourceLabels'

const PART_SEPARATOR = ' · '

/** "storefront · expected Pod 2" becomes two lines, because its end is what tells it from the next one. */
function nameLines(name: string): { main: string; end?: string } {
  const split = name.lastIndexOf(PART_SEPARATOR)
  if (split < 0) return { main: name }
  return { main: name.slice(0, split), end: name.slice(split + PART_SEPARATOR.length).replace('expected ', '') }
}

/** A card seen from far away: its icon and its name, in type large enough to read at that zoom. */
export function FarCard({ resource, selected }: { resource: ResourceNode; selected?: boolean }) {
  const Icon = categoryIcons[resource.category]
  const name = resource.missing?.name ?? resource.name
  const { main, end } = nameLines(name)
  const classes = [
    'resource-node is-far', resource.category, resource.provenance,
    resource.missing && 'missing', selected && 'selected',
  ].filter(Boolean).join(' ')
  return (
    <div className={classes}>
      {/* React Flow reads these whenever a card comes on screen, and drops the card's links without them. */}
      <Handle className="resource-handle" type="target" position={Position.Top} isConnectable={false} />
      <Handle className="resource-handle" type="source" position={Position.Bottom} isConnectable={false} />
      <Icon size={38} strokeWidth={1.8} aria-hidden="true" />
      {/* The same words, in the same order, as the full card: zooming out must not change what a screen reader says. */}
      <span className="visually-hidden">{kindLabel(resource)} {resource.provenance} {name} {placeLabel(resource)}</span>
      <span className={end ? 'far-name in-two-parts' : 'far-name'} aria-hidden="true">
        <span>{main}</span>
        {end && <span>{end}</span>}
      </span>
      {resource.missing && <TriangleAlert className="far-missing" size={34} strokeWidth={2} aria-hidden="true" />}
    </div>
  )
}
