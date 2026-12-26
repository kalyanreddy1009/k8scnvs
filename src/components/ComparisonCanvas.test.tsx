// SPDX-License-Identifier: AGPL-3.0-only
import { act, cleanup, render } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { analyzeManifest, simulateScenario } from '../core'
import { compareGraphs } from './compareGraphs'
import { ComparisonCanvas } from './ComparisonCanvas'

// Only the classes given to the cards are under test, so the diagram library is a plain list here.
vi.mock('@xyflow/react', () => ({
  ReactFlow: ({ nodes }: { nodes: Array<{ id: string; className?: string }> }) => (
    <ul>{nodes.map((node) => <li key={node.id} data-id={node.id} className={node.className} />)}</ul>
  ),
  Background: (): ReactNode => null,
  MiniMap: (): ReactNode => null,
  BackgroundVariant: { Dots: 'dots' },
  MarkerType: { ArrowClosed: 'arrowclosed' },
}))
vi.mock('./useStaticLayout', () => ({
  useStaticLayout: (nodes: Array<{ id: string }>) => Object.fromEntries(nodes.map((node) => [node.id, { x: 0, y: 0 }])),
}))

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const analysis = analyzeManifest(`apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  replicas: 1
  selector:
    matchLabels:
      app: web
  template:
    metadata:
      labels:
        app: web
    spec:
      containers:
        - name: web
          image: nginx:1.27
`)
const scaled = (replicas: number) => compareGraphs(
  analysis.graph,
  simulateScenario(analysis, { scenario: 'scaling', resourceId: analysis.resources[0]!.id, replicas }).graph,
)
const canvas = (replicas: number, label: string) => {
  const comparison = scaled(replicas)
  return <ComparisonCanvas nodes={comparison.nodes} edges={comparison.edges} theme="dark" label={label} />
}
const moving = (container: HTMLElement, className: string) =>
  [...container.querySelectorAll(`.${className}`)].map((card) => card.getAttribute('data-id')!.match(/\d+$/)?.[0])

describe('ComparisonCanvas motion', () => {
  it('raises only the Pod that each further replica adds', () => {
    const view = render(canvas(2, 'scaling up'))
    expect(moving(view.container, 'arriving')).toEqual(['2'])

    for (const replicas of [3, 4]) {
      act(() => { vi.advanceTimersByTime(2000) })
      view.rerender(canvas(replicas, 'scaling up'))
      expect(moving(view.container, 'arriving')).toEqual([String(replicas)])
    }
  })

  it('does not restart a card that is still rising when the next one is added', () => {
    const view = render(canvas(2, 'typing'))
    act(() => { vi.advanceTimersByTime(100) })

    view.rerender(canvas(3, 'typing'))

    expect(moving(view.container, 'arriving')).toEqual(['2', '3'])
    act(() => { vi.advanceTimersByTime(1900) })
    expect(moving(view.container, 'arriving')).toEqual(['3'])
  })

  it('animates nothing when the page is left and opened again', () => {
    render(canvas(3, 'remount')).unmount()

    const view = render(canvas(3, 'remount'))

    expect(moving(view.container, 'arriving')).toEqual([])
  })

  it('lets a card that went away and came back play again', () => {
    const view = render(canvas(2, 'again'))
    view.rerender(canvas(1, 'again'))
    act(() => { vi.advanceTimersByTime(2000) })

    view.rerender(canvas(2, 'again'))

    expect(moving(view.container, 'arriving')).toEqual(['2'])
  })
})
