// SPDX-License-Identifier: AGPL-3.0-only
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTheme } from './useTheme'

const STORAGE_KEY = 'k8scnvs-theme'

// A stand-in for the system colour scheme: `systemLight` drives the query, and `emit` fires its change event.
let systemLight = false
let listeners = new Set<(event: { matches: boolean }) => void>()

function stubSystemScheme(light: boolean) {
  systemLight = light
  listeners = new Set()
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: vi.fn((query: string) => ({
      media: query,
      get matches() { return query === '(prefers-color-scheme: light)' ? systemLight : false },
      addEventListener: (_type: string, listener: (event: { matches: boolean }) => void) => listeners.add(listener),
      removeEventListener: (_type: string, listener: (event: { matches: boolean }) => void) => listeners.delete(listener),
    })),
  })
}

function changeSystemScheme(light: boolean) {
  systemLight = light
  act(() => {
    listeners.forEach((listener) => listener({ matches: light }))
  })
}

beforeEach(() => {
  localStorage.clear()
  stubSystemScheme(false)
})

afterEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
  delete (window as Partial<Window>).matchMedia
  delete document.documentElement.dataset.theme
})

describe('useTheme', () => {
  it('follows a light system colour scheme', () => {
    stubSystemScheme(true)

    const { result } = renderHook(() => useTheme())

    expect(result.current.theme).toBe('light')
    expect(document.documentElement.dataset.theme).toBe('light')
  })

  it('defaults to dark when the system prefers dark', () => {
    const { result } = renderHook(() => useTheme())

    expect(result.current.theme).toBe('dark')
    expect(window.matchMedia).toHaveBeenCalledWith('(prefers-color-scheme: light)')
  })

  it('updates when the system colour scheme changes', () => {
    const { result } = renderHook(() => useTheme())

    changeSystemScheme(true)
    expect(result.current.theme).toBe('light')

    changeSystemScheme(false)
    expect(result.current.theme).toBe('dark')
  })

  it('stores a toggled theme and keeps it in place when the system changes', () => {
    const { result } = renderHook(() => useTheme())

    act(() => result.current.toggleTheme())

    expect(result.current.theme).toBe('light')
    expect(localStorage.getItem(STORAGE_KEY)).toBe('light')

    changeSystemScheme(false)
    changeSystemScheme(true)
    expect(result.current.theme).toBe('light')
  })

  it('restores a stored choice on load in preference to the system scheme', () => {
    stubSystemScheme(true)
    localStorage.setItem(STORAGE_KEY, 'dark')

    const { result } = renderHook(() => useTheme())

    expect(result.current.theme).toBe('dark')
  })

  it('still toggles when localStorage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
    const { result } = renderHook(() => useTheme())

    expect(result.current.theme).toBe('dark')
    act(() => result.current.toggleTheme())

    expect(result.current.theme).toBe('light')
    expect(document.documentElement.dataset.theme).toBe('light')
  })
})
