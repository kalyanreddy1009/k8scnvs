// SPDX-License-Identifier: AGPL-3.0-only
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useArrivals } from './useGraphArrivals'

const diagram = (nodes: string[], edges: string[] = []) => ({
  nodes: nodes.map((id) => ({ id })),
  edges: edges.map((id) => ({ id })),
})

// What was shown is remembered for the session, so each test is a project of its own.
let count = 0
let project = ''
beforeEach(() => {
  vi.useFakeTimers()
  project = `project-${count += 1}`
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function show(graph = diagram(['a', 'b'], ['ab']), initial: Partial<{ projectId: string; view: string; drawn: boolean }> = {}) {
  const first = { graph, projectId: project, view: 'application', drawn: true, ...initial }
  let props = first
  const view = renderHook((next: typeof first) => useArrivals(next.graph, next.projectId, next.view, next.drawn), { initialProps: first })
  return {
    ...view,
    change: (next: Partial<typeof first>) => {
      props = { ...props, ...next }
      view.rerender(props)
    },
    cards: () => [...view.result.current.nodes.keys()],
    links: () => [...view.result.current.edges.keys()],
  }
}
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms) })

describe('useArrivals', () => {
  it('raises the first diagram and forgets it after 2 s', () => {
    const view = show()
    expect(view.cards()).toEqual(['a', 'b'])
    expect(view.links()).toEqual([])

    wait(2000)

    expect(view.cards()).toEqual([])
  })

  it('does not start the clock before the diagram is drawn', () => {
    const view = show(undefined, { drawn: false })

    wait(5000)
    expect(view.cards()).toEqual(['a', 'b'])

    view.change({ drawn: true })
    wait(2000)
    expect(view.cards()).toEqual([])
  })

  it('gives a late card its full time, however slow its layout was', () => {
    const view = show()
    wait(2000)

    view.change({ graph: diagram(['a', 'b', 'c'], ['ab', 'bc']), drawn: false })
    wait(3000)
    expect(view.cards()).toEqual(['c'])

    view.change({ drawn: true })
    wait(1900)
    expect(view.links()).toEqual(['bc'])
    wait(100)
    expect(view.links()).toEqual([])
  })

  it('stops the clock of arrivals that a new view has already forgotten', () => {
    const view = show()
    expect(vi.getTimerCount()).toBe(1)

    view.change({ view: 'network' })

    expect(vi.getTimerCount()).toBe(0)
  })

  it('replays nothing when the page is left and opened again', () => {
    show().unmount()

    expect(show().cards()).toEqual([])
  })

  it('shows what was added while the page was away', () => {
    show().unmount()

    const view = show(diagram(['a', 'b', 'c'], ['ab', 'ac']))

    expect(view.cards()).toEqual(['c'])
    expect(view.links()).toEqual(['ac'])
  })

  it('forgets arrivals when the view changes', () => {
    const view = show()

    view.change({ view: 'network' })

    expect(view.cards()).toEqual([])
  })

  it('replays nothing for an edit after a variant was created', () => {
    const view = show()
    wait(2000)

    // Creating a variant leaves the graph as it is; a comment then makes a new graph with the same ids.
    view.change({ graph: diagram(['a', 'b'], ['ab']) })

    expect(view.cards()).toEqual([])
    expect(view.links()).toEqual([])
  })

  it('raises only the new ids of another variant', () => {
    const view = show()
    wait(2000)

    view.change({ graph: diagram(['a', 'c'], ['ac']) })

    expect(view.cards()).toEqual(['c'])
    expect(view.links()).toEqual(['ac'])
  })

  it('raises everything of a project not seen yet, even while it was still being read', () => {
    const view = show()
    wait(2000)

    view.change({ projectId: `${project}-new`, graph: diagram([]) })
    view.change({ graph: diagram(['a', 'z'], ['az']), view: 'network' })

    expect(view.cards()).toEqual(['a', 'z'])
    expect(view.links()).toEqual([])
  })

  it('compares with the last diagram that had anything in it', () => {
    const view = show()
    wait(2000)

    view.change({ graph: diagram([]) })
    view.change({ graph: diagram(['a', 'b'], ['ab']) })

    expect(view.cards()).toEqual([])
  })

  it('ends each arrival 2 s after it began, while edits continue', () => {
    const view = show()
    wait(1500)
    view.change({ graph: diagram(['a', 'b', 'c'], ['ab']) })

    wait(500)
    expect(view.cards()).toEqual(['c'])

    for (let edit = 0; edit < 5; edit += 1) {
      wait(300)
      view.change({ graph: diagram(['a', 'b', 'c'], ['ab']) })
    }
    expect(view.cards()).toEqual([])
  })

  it('keeps the same result through an edit that adds and removes nothing', () => {
    const view = show()
    const before = view.result.current

    view.change({ graph: diagram(['a', 'b'], ['ab']) })

    expect(view.result.current).toBe(before)
  })

  it('animates nothing for more than 40 new ids', () => {
    const view = show(diagram(Array.from({ length: 41 }, (_, index) => `n${index}`)))

    expect(view.cards()).toEqual([])
  })
})
