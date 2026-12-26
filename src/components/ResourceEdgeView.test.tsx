// SPDX-License-Identifier: AGPL-3.0-only
import { cleanup, render } from '@testing-library/react'
import { Position } from '@xyflow/react'
import type { ComponentProps, ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ResourceEdgeView } from './ResourceEdgeView'

vi.mock('@xyflow/react', async (original) => ({
  ...await original<typeof import('@xyflow/react')>(),
  BaseEdge: ({ path }: { path: string }) => <path d={path} />,
  EdgeLabelRenderer: (): ReactNode => null,
}))
afterEach(() => cleanup())

const edge = (highlightType?: 'selector') => {
  const props = {
    id: 'ab', sourceX: 0, sourceY: 0, targetX: 0, targetY: 100, sourcePosition: Position.Bottom, targetPosition: Position.Top,
    data: { relationship: { id: 'ab', source: 'a', target: 'b', type: 'owner', label: 'owns' }, arrival: 0, highlightType },
  } as unknown as ComponentProps<typeof ResourceEdgeView>
  return <svg><ResourceEdgeView {...props} /></svg>
}

describe('ResourceEdgeView arrival', () => {
  it('keeps one pulse through a highlight change, hidden while the link is dimmed', () => {
    const view = render(edge())
    const pulse = view.container.querySelector('.edge-pulse')!

    view.rerender(edge('selector'))
    expect(view.container.querySelector('.edge-pulse')).toBe(pulse)
    expect(pulse.classList.contains('dimmed')).toBe(true)

    view.rerender(edge())
    expect(view.container.querySelector('.edge-pulse')).toBe(pulse)
    expect(pulse.classList.contains('dimmed')).toBe(false)
  })
})
