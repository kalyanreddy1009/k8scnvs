// SPDX-License-Identifier: AGPL-3.0-only
import { renderHook, waitFor, cleanup } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ResourceNode } from '../core'
import { runLayout } from '../workers/layoutClient'
import { NODE_WIDTH, nodeHeight } from './layoutModel'
import { gridPositions, useStaticLayout } from './useStaticLayout'

vi.mock('../workers/layoutClient', () => ({ runLayout: vi.fn() }))

function resource(id: string): ResourceNode {
  return {
    id,
    kind: 'Pod',
    name: id,
    namespace: 'shop',
    scope: 'namespaced',
    category: 'workload',
    provenance: 'expected',
    labels: {},
    containers: [],
    synthetic: true,
  }
}

const nodes = ['a', 'b', 'c', 'd', 'e'].map(resource)
const edges: never[] = []
const laidOut = { a: { x: 0, y: 0 }, b: { x: 300, y: 0 }, c: { x: 0, y: 200 }, d: { x: 300, y: 200 }, e: { x: 600, y: 0 } }

beforeEach(() => {
  vi.mocked(runLayout).mockReset()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('gridPositions', () => {
  it('gives every node its own spot that does not overlap any other node', () => {
    const positions = gridPositions(nodes)

    expect(Object.keys(positions).sort()).toEqual(['a', 'b', 'c', 'd', 'e'])
    const rects = nodes.map((node) => {
      const { x, y } = positions[node.id]!
      return { id: node.id, left: x, right: x + NODE_WIDTH, top: y, bottom: y + nodeHeight(node) }
    })
    for (const [index, first] of rects.entries()) {
      for (const second of rects.slice(index + 1)) {
        const apart = first.right <= second.left || second.right <= first.left
          || first.bottom <= second.top || second.bottom <= first.top
        expect(apart, `${first.id} overlaps ${second.id}`).toBe(true)
      }
    }
  })
})

describe('useStaticLayout', () => {
  it('returns null until the first layout is ready, then the laid-out positions', async () => {
    let resolveLayout: (value: typeof laidOut) => void = () => undefined
    const cancel = vi.fn()
    vi.mocked(runLayout).mockReturnValue({
      promise: new Promise((resolve) => { resolveLayout = resolve }),
      cancel,
    })

    const { result } = renderHook(() => useStaticLayout(nodes, edges))

    expect(result.current).toBeNull()
    resolveLayout(laidOut)
    await waitFor(() => expect(result.current).toEqual(laidOut))
  })

  it('falls back to the grid positions when the layout promise rejects', async () => {
    vi.mocked(runLayout).mockReturnValue({
      promise: Promise.reject(new Error('engine failed')),
      cancel: vi.fn(),
    })

    const { result } = renderHook(() => useStaticLayout(nodes, edges))

    await waitFor(() => expect(result.current).toEqual(gridPositions(nodes)))
  })

  it('cancels the layout job when unmounted', () => {
    const cancel = vi.fn()
    vi.mocked(runLayout).mockReturnValue({ promise: new Promise(() => undefined), cancel })
    const { unmount } = renderHook(() => useStaticLayout(nodes, edges))

    unmount()

    expect(cancel).toHaveBeenCalledTimes(1)
  })
})
