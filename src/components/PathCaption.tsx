// SPDX-License-Identifier: AGPL-3.0-only
import { Fragment, useMemo } from 'react'
import { ArrowRight } from 'lucide-react'
import type { ResourceNode } from '../core'
import { pathSteps } from './pathSteps'

/**
 * Names the chosen path in one line, inside the graph's bottom-left panel. It stays mounted when empty,
 * so screen readers hear each change.
 */
export function PathCaption({ nodes, order, selectedId }: {
  nodes: readonly ResourceNode[]
  order: ReadonlyMap<string, number>
  selectedId: string | null
}) {
  const steps = useMemo(() => (selectedId ? pathSteps(nodes, order, selectedId) : []), [nodes, order, selectedId])
  // The chosen card is the first step, or the second when something comes before it.
  const chosenHop = selectedId ? order.get(selectedId) : undefined
  const chosenIndex = chosenHop !== undefined && nodes.some((node) => (order.get(node.id) ?? Infinity) < chosenHop) ? 1 : 0
  return (
    <p role="status" className="path-caption">
      {steps.length > 0 && <span className="visually-hidden">Path: </span>}
      {steps.map((step, index) => (
        <Fragment key={index}>
          {index > 0 && (
            <>
              <ArrowRight size={13} aria-hidden="true" />
              <span className="visually-hidden"> to </span>
            </>
          )}
          <span className={index === chosenIndex ? 'path-caption-chosen' : 'path-caption-step'}>{step}</span>
        </Fragment>
      ))}
    </p>
  )
}
