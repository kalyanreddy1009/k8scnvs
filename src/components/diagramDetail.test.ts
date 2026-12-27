// SPDX-License-Identifier: AGPL-3.0-only
import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FAR_ZOOM, useDiagramDetail } from './diagramDetail'

const viewport = vi.hoisted(() => ({ zoom: 1 }))

// The hook reads the zoom through the viewport store selector, so the mock applies the selector to a fixed viewport.
vi.mock('@xyflow/react', async (original) => ({
  ...await original<typeof import('@xyflow/react')>(),
  useViewportStore: (selector: (state: { transform: [number, number, number] }) => unknown) =>
    selector({ transform: [0, 0, viewport.zoom] }),
}))

afterEach(() => {
  cleanup()
  viewport.zoom = 1
})

describe('useDiagramDetail', () => {
  it('is full detail exactly at the far zoom', () => {
    viewport.zoom = FAR_ZOOM
    expect(renderHook(() => useDiagramDetail()).result.current).toBe('full')
  })

  it('follows the zoom', () => {
    const view = renderHook(() => useDiagramDetail())
    expect(view.result.current).toBe('full')
    viewport.zoom = FAR_ZOOM - 0.01
    view.rerender()
    expect(view.result.current).toBe('far')
  })
})
