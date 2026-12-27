// SPDX-License-Identifier: AGPL-3.0-only
import { act, cleanup, render } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { analyzeManifest, simulateScenario } from '../core'
import { compareGraphs } from './compareGraphs'
import { ComparisonCanvas } from './ComparisonCanvas'
import { ComparisonEdgeView } from './ComparisonEdgeView'
import { Position } from '@xyflow/react'
import type { ComponentProps } from 'react'

// Only the classes given to the cards are under test, so the diagram library is a plain list here.
vi.mock('@xyflow/react', async (original) => ({
  ...await original<typeof import('@xyflow/react')>(),
  ReactFlow: ({ nodes, edges, children }: {
    nodes: Array<{ id: string; className?: string }>
    edges: Array<{ id: string; source: string; data?: { label: string; labelSlot?: number } }>
    children?: ReactNode
  }) => (
    <>
      <ul>{nodes.map((node) => <li key={node.id} data-id={node.id} className={node.className} />)}</ul>
      <ol>{edges.map((edge) => (
        <li key={edge.id} data-source={edge.source} data-label={edge.data?.label} data-label-slot={edge.data?.labelSlot ?? 'none'} />
      ))}</ol>
      {children}
    </>
  ),
  Background: (): ReactNode => null,
  MiniMap: () => <div className="react-flow__minimap" />,
  BaseEdge: ({ path, className }: { path: string; className?: string }) => <path d={path} className={className} />,
  EdgeLabelRenderer: ({ children }: { children: ReactNode }) => <>{children}</>,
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

describe('ComparisonCanvas focus', () => {
  const focusedCanvas = (focus: readonly string[] | undefined) => {
    const comparison = scaled(3)
    return (
      <ComparisonCanvas
        nodes={comparison.nodes}
        edges={comparison.edges}
        theme="dark"
        label="focus"
        {...(focus && { focus })}
      />
    )
  }

  it('has no focus state without the focus prop', () => {
    const view = render(focusedCanvas(undefined))

    expect(view.container.querySelector('.has-focus')).toBeNull()
    expect(view.container.querySelector('.in-focus')).toBeNull()
  })

  it('marks the wrapper and the cards in focus when focus is given', () => {
    const view = render(focusedCanvas([analysis.resources[0]!.id]))

    expect(view.container.querySelector('.has-focus')).not.toBeNull()
    expect(view.container.querySelectorAll('.in-focus').length).toBeGreaterThan(0)
  })
})

describe('ComparisonCanvas overview map', () => {
  it('hides the overview map on a small diagram', () => {
    const view = render(canvas(1, 'small'))
    expect(view.container.querySelector('.react-flow__minimap')).toBeNull()
  })

  it('shows the overview map on a diagram of 20 cards or more', () => {
    // Scaling adds only one card per comparison, so 20 cards are copied from one of them here.
    const [card] = scaled(1).nodes
    const nodes = Array.from({ length: 20 }, (_, index) => ({
      ...card!,
      resource: { ...card!.resource, id: `card-${index}` },
    }))
    const view = render(<ComparisonCanvas nodes={nodes} edges={[]} theme="dark" label="large" />)
    expect(view.container.querySelector('.react-flow__minimap')).not.toBeNull()
  })
})

describe('ComparisonCanvas link labels', () => {
  it('shows a label once for links that share a source and a label', () => {
    const view = render(canvas(3, 'shared labels'))
    const links = [...view.container.querySelectorAll('ol > li')] as HTMLElement[]
    const labelled = new Map<string, number>()
    for (const link of links) {
      const key = `${link.getAttribute('data-source')}|${link.getAttribute('data-label')}`
      const shown = link.getAttribute('data-label-slot') === 'none' ? 0 : 1
      labelled.set(key, (labelled.get(key) ?? 0) + shown)
    }
    expect(labelled.size).toBeGreaterThan(0)
    for (const count of labelled.values()) expect(count).toBe(1)
  })
})

describe('ComparisonEdgeView', () => {
  const edge = (labelSlot?: number) => {
    const props = {
      id: 'ab', sourceX: 0, sourceY: 0, targetX: 40, targetY: 100, sourcePosition: Position.Bottom, targetPosition: Position.Top,
      data: { label: 'owns', status: 'added', inFocus: false, ...(labelSlot !== undefined && { labelSlot }) },
    } as unknown as ComponentProps<typeof ComparisonEdgeView>
    return <svg><ComparisonEdgeView {...props} /></svg>
  }

  it('draws no label when the link has no slot', () => {
    const view = render(edge())
    expect(view.container.querySelector('.resource-edge-label')).toBeNull()
  })

  it('draws the label in its slot above the target', () => {
    const view = render(edge(1))
    const label = view.container.querySelector('.resource-edge-label.render-diff-label.added')!
    expect(label.textContent).toBe('owns')
    expect(label.getAttribute('style')).toContain('translate(40px, 56px)')
  })
})
