// SPDX-License-Identifier: AGPL-3.0-only
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { STEP_MS, useStepPlayback } from './useStepPlayback'

function stubReducedMotion(reduce: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: reduce && query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }))
}

beforeEach(() => {
  vi.useFakeTimers()
  stubReducedMotion(false)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('useStepPlayback', () => {
  it('starts a new timer when the key changes, even with the same number of steps', () => {
    const { result, rerender } = renderHook(({ scenario }) => useStepPlayback(3, scenario), { initialProps: { scenario: 'a' } })
    act(() => { vi.advanceTimersByTime(STEP_MS - 1000) })
    rerender({ scenario: 'b' })
    act(() => { vi.advanceTimersByTime(1000) })
    expect(result.current.active).toBe(0)

    act(() => { vi.advanceTimersByTime(STEP_MS - 1000) })
    expect(result.current.active).toBe(1)
  })

  it('plays on its own, one step each interval, and stops on the last step', () => {
    const { result } = renderHook(() => useStepPlayback(3, 'a'))
    expect(result.current.active).toBe(0)
    expect(result.current.playing).toBe(true)

    act(() => { vi.advanceTimersByTime(STEP_MS) })
    expect(result.current.active).toBe(1)

    act(() => { vi.advanceTimersByTime(STEP_MS) })
    expect(result.current.active).toBe(2)
    expect(result.current.playing).toBe(false)

    act(() => { vi.advanceTimersByTime(STEP_MS * 3) })
    expect(result.current.active).toBe(2)
  })

  it('holds the step when paused', () => {
    const { result } = renderHook(() => useStepPlayback(3, 'a'))
    act(() => { vi.advanceTimersByTime(STEP_MS) })

    act(() => result.current.pause())
    act(() => { vi.advanceTimersByTime(STEP_MS * 2) })

    expect(result.current.active).toBe(1)
    expect(result.current.playing).toBe(false)
  })

  it('pauses when a step is chosen', () => {
    const { result } = renderHook(() => useStepPlayback(4, 'a'))

    act(() => result.current.goTo(2))

    expect(result.current.active).toBe(2)
    expect(result.current.playing).toBe(false)
  })

  it('pauses on next and previous and stays inside the ends', () => {
    const { result } = renderHook(() => useStepPlayback(2, 'a'))

    act(() => result.current.next())
    act(() => result.current.next())
    expect(result.current.active).toBe(1)

    act(() => result.current.previous())
    act(() => result.current.previous())
    expect(result.current.active).toBe(0)
    expect(result.current.playing).toBe(false)
  })

  it('starts again from the first step when play is pressed on the last one', () => {
    const { result } = renderHook(() => useStepPlayback(2, 'a'))
    act(() => result.current.goTo(1))

    act(() => result.current.play())

    expect(result.current.active).toBe(0)
    expect(result.current.playing).toBe(true)
  })

  it('restarts from the first step and plays again when the key changes', () => {
    const { result, rerender } = renderHook(({ id }: { id: string }) => useStepPlayback(3, id), {
      initialProps: { id: 'a' },
    })
    act(() => { vi.advanceTimersByTime(STEP_MS) })
    act(() => result.current.pause())

    rerender({ id: 'b' })

    expect(result.current.active).toBe(0)
    expect(result.current.playing).toBe(true)
  })

  it('does not advance while the page is hidden', () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    const { result } = renderHook(() => useStepPlayback(3, 'a'))

    act(() => { vi.advanceTimersByTime(STEP_MS * 2) })
    expect(result.current.active).toBe(0)

    hidden.mockReturnValue(false)
    act(() => { vi.advanceTimersByTime(STEP_MS) })
    expect(result.current.active).toBe(1)
    hidden.mockRestore()
  })

  it('never starts on its own with reduced motion, but play still works', () => {
    stubReducedMotion(true)
    const { result } = renderHook(() => useStepPlayback(3, 'a'))
    expect(result.current.playing).toBe(false)

    act(() => { vi.advanceTimersByTime(STEP_MS * 3) })
    expect(result.current.active).toBe(0)

    act(() => result.current.play())
    act(() => { vi.advanceTimersByTime(STEP_MS) })
    expect(result.current.active).toBe(1)
  })

  it('clears its timer on unmount', () => {
    const clear = vi.spyOn(globalThis, 'clearTimeout')
    const { unmount } = renderHook(() => useStepPlayback(3, 'a'))

    unmount()

    expect(clear).toHaveBeenCalled()
    clear.mockRestore()
  })
})
