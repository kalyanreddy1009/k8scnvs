// SPDX-License-Identifier: AGPL-3.0-only
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AnalysisResult, ResourceGraph, ResourceNode } from '../core'
import { useWorkspaceStore } from '../store/workspace'
import { DiagramPane } from './DiagramPane'
import { MAP_THRESHOLD } from './diagramScope'

vi.mock('./GraphCanvas', () => ({
  GraphCanvas: ({ place, heading }: { place?: string; heading?: ReactNode }) => (
    <div data-testid="canvas" data-place={place ?? ''}>{heading}</div>
  ),
}))

afterEach(() => cleanup())

function node(id: string, namespace: string): ResourceNode {
  return {
    id,
    kind: 'Service',
    name: id,
    namespace,
    scope: 'namespaced',
    category: 'network',
    provenance: 'declared',
    labels: {},
    containers: [],
    synthetic: false,
  }
}

function graphOf(nodes: ResourceNode[]): ResourceGraph {
  return { nodes, edges: [], diagnostics: [] }
}

/** Three namespaces, enough resources for the map. */
function largeGraph(): ResourceGraph {
  return graphOf(Array.from({ length: MAP_THRESHOLD + 10 }, (_, index) => node(`r${index}`, `ns${index % 3 + 1}`)))
}

function smallGraph(): ResourceGraph {
  return graphOf([node('a', 'shop'), node('b', 'shop')])
}

function setGraph(graph: ResourceGraph, projectId = 'project-1') {
  act(() => {
    useWorkspaceStore.setState({
      projectId,
      activeVariantId: 'variant-1',
      lastValidAnalysis: { valid: true, resources: [], graph, diagnostics: [], documents: [] } as unknown as AnalysisResult,
      selectedNodeId: null,
      selectionSequence: 0,
    })
  })
}

function slab(namespace: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(`[data-namespace="${namespace}"]`)
  if (!element) throw new Error(`no slab for ${namespace}`)
  return element
}

/** Finds a slab by comparing its namespace as data, so names with quotes work. */
function slabNamed(namespace: string): HTMLElement {
  const element = Array.from(document.querySelectorAll<HTMLElement>('[data-namespace]'))
    .find((candidate) => candidate.dataset.namespace === namespace)
  if (!element) throw new Error(`no slab for ${namespace}`)
  return element
}

function renderPane() {
  return render(<DiagramPane theme="dark" onBrowseExamples={() => {}} />)
}

beforeEach(() => {
  setGraph(largeGraph())
  // jsdom has no layout, so scrolling into view is stubbed.
  Element.prototype.scrollIntoView = vi.fn()
})

describe('DiagramPane', () => {
  it('shows the diagram directly for a small project, with no map and no trail', () => {
    setGraph(smallGraph())
    renderPane()

    expect(screen.getByTestId('canvas')).toBeTruthy()
    expect(screen.queryByRole('heading', { level: 1, name: 'Project map' })).toBeNull()
    expect(screen.queryByRole('navigation', { name: 'Diagram' })).toBeNull()
  })

  it('opens a large project on the map with one slab per namespace', () => {
    renderPane()

    expect(screen.getByRole('heading', { level: 1, name: 'Project map' })).toBeTruthy()
    expect(document.querySelectorAll('.map-place')).toHaveLength(3)
  })

  it('opens a place with its own diagram and moves focus to the trail', () => {
    renderPane()
    fireEvent.click(slab('ns2'))

    expect(screen.getByTestId('canvas').getAttribute('data-place')).toBe('ns2')
    expect(screen.getByRole('heading', { level: 1, name: 'ns2' })).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Project map' }))
  })

  it('goes back to the map and moves focus to the slab of the place it left', () => {
    renderPane()
    fireEvent.click(slab('ns2'))
    fireEvent.click(screen.getByRole('button', { name: 'Project map' }))

    expect(screen.getByRole('heading', { level: 1, name: 'Project map' })).toBeTruthy()
    expect(document.activeElement).toBe(slab('ns2'))
  })

  it('shows everything when asked, labelled Everything', () => {
    renderPane()
    fireEvent.click(screen.getByRole('button', { name: 'Show everything at once' }))

    const trail = screen.getByRole('navigation', { name: 'Diagram' })
    expect(within(trail).getByRole('heading', { level: 1, name: 'Everything' })).toBeTruthy()
    expect(screen.getByTestId('canvas').getAttribute('data-place')).toBe('')
  })

  it('opens the place of a resource selected elsewhere', () => {
    renderPane()
    const target = largeGraph().nodes.find((candidate) => candidate.namespace === 'ns3')!
    act(() => useWorkspaceStore.getState().selectNode(target.id))

    expect(screen.getByRole('heading', { level: 1, name: 'ns3' })).toBeTruthy()
  })

  it('returns to the map when its place has no resources any more', () => {
    renderPane()
    fireEvent.click(slab('ns2'))
    const remaining = largeGraph().nodes.filter((candidate) => candidate.namespace !== 'ns2')
    setGraph(graphOf([...remaining, ...Array.from({ length: 100 }, (_, index) => node(`extra${index}`, 'ns1'))]))

    expect(screen.getByRole('heading', { level: 1, name: 'Project map' })).toBeTruthy()
  })

  it('moves focus into the trail when everything is shown', () => {
    renderPane()
    fireEvent.click(screen.getByRole('button', { name: 'Show everything at once' }))

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Project map' }))
  })

  it('goes back from everything to the map and moves focus to Show everything', () => {
    renderPane()
    fireEvent.click(screen.getByRole('button', { name: 'Show everything at once' }))
    fireEvent.click(screen.getByRole('button', { name: 'Project map' }))

    expect(screen.getByRole('heading', { level: 1, name: 'Project map' })).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Show everything at once' }))
  })

  it('returns focus to a slab whose namespace contains a double quote', () => {
    setGraph(graphOf([...largeGraph().nodes, node('quoted', 'a"b')]))
    renderPane()
    fireEvent.click(slabNamed('a"b'))
    fireEvent.click(screen.getByRole('button', { name: 'Project map' }))

    expect(document.activeElement).toBe(slabNamed('a"b'))
  })

  it('starts a new project on the map', () => {
    renderPane()
    fireEvent.click(slab('ns1'))
    setGraph(largeGraph(), 'project-2')

    expect(screen.getByRole('heading', { level: 1, name: 'Project map' })).toBeTruthy()
  })
})
