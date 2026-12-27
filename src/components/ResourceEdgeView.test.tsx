// SPDX-License-Identifier: AGPL-3.0-only
import { cleanup, render } from '@testing-library/react'
import { Position } from '@xyflow/react'
import type { ComponentProps, ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ResourceEdgeView } from './ResourceEdgeView'
import { DiagramDetailContext } from './diagramDetail'

vi.mock('@xyflow/react', async (original) => ({
  ...await original<typeof import('@xyflow/react')>(),
  BaseEdge: ({ path, className, interactionWidth }: { path: string; className?: string; interactionWidth?: number }) =>
    <path d={path} className={className} data-press-width={interactionWidth} />,
  EdgeLabelRenderer: (): ReactNode => null,
}))
afterEach(() => cleanup())

const edge = (highlightType?: 'selector', pathData: { pathOrder?: number; pathLights?: boolean } = {}) => {
  const props = {
    id: 'ab', sourceX: 0, sourceY: 0, targetX: 0, targetY: 100, sourcePosition: Position.Bottom, targetPosition: Position.Top,
    data: { relationship: { id: 'ab', source: 'a', target: 'b', type: 'owner', label: 'owns' }, arrival: 0, highlightType, ...pathData },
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

describe('ResourceEdgeView path', () => {
  it('draws a moving light on a link of the path when lights are on', () => {
    const view = render(edge(undefined, { pathOrder: 1, pathLights: true }))
    const light = view.container.querySelector('.edge-flow')!
    expect(light).not.toBeNull()
    expect(light.getAttribute('aria-hidden')).toBe('true')
  })

  it('draws no light when the path has too many links to light', () => {
    const view = render(edge(undefined, { pathOrder: 1, pathLights: false }))
    expect(view.container.querySelector('.edge-flow')).toBeNull()
  })

  it('draws no light on a link that is not on the path', () => {
    const view = render(edge(undefined, { pathLights: true }))
    expect(view.container.querySelector('.edge-flow')).toBeNull()
  })
})

describe('ResourceEdgeView far detail', () => {
  it('draws one line and its press area, with no label, arrow or animation', () => {
    const view = render(<DiagramDetailContext value="far">{edge('selector', { pathOrder: 1, pathLights: true })}</DiagramDetailContext>)
    expect(view.container.querySelectorAll('path')).toHaveLength(1)
    const line = view.container.querySelector('path.resource-edge')!
    expect(Number(line.getAttribute('data-press-width'))).toBeGreaterThan(0)
    expect(view.container.querySelector('.resource-edge-label')).toBeNull()
    expect(view.container.querySelector('.edge-flow')).toBeNull()
    expect(view.container.querySelector('.edge-pulse')).toBeNull()
  })
})
