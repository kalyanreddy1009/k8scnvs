// SPDX-License-Identifier: AGPL-3.0-only
import { act, cleanup, renderHook } from '@testing-library/react'
import type { FocusEvent } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useFocusKeeper } from './useFocusKeeper'

interface Page {
  canvas: HTMLDivElement
  card: HTMLButtonElement
  search: HTMLInputElement
  node: HTMLDivElement
}

function buildPage(): Page {
  const canvas = document.createElement('div')
  canvas.tabIndex = -1
  const node = document.createElement('div')
  node.className = 'react-flow__node'
  const card = document.createElement('button')
  node.append(card)
  const search = document.createElement('input')
  canvas.append(node, search)
  document.body.append(canvas)
  return { canvas, card, search, node }
}

function focusEvent(target: EventTarget): FocusEvent<HTMLElement> {
  return { target } as unknown as FocusEvent<HTMLElement>
}

describe('useFocusKeeper', () => {
  let page: Page

  beforeEach(() => {
    page = buildPage()
  })

  afterEach(() => {
    cleanup()
    page.canvas.remove()
  })

  it('moves focus to the canvas when the focused card has left the page', () => {
    const { result } = renderHook(() => useFocusKeeper({ current: page.canvas }))
    page.card.focus()
    act(() => result.current.onFocusCapture(focusEvent(page.card)))

    page.node.remove()
    act(() => result.current.keepFocus())

    expect(document.activeElement).toBe(page.canvas)
  })

  it('leaves focus alone when the user has moved it to the search field', () => {
    const { result } = renderHook(() => useFocusKeeper({ current: page.canvas }))
    page.card.focus()
    act(() => result.current.onFocusCapture(focusEvent(page.card)))
    page.search.focus()
    act(() => result.current.onFocusCapture(focusEvent(page.search)))

    page.node.remove()
    act(() => result.current.keepFocus())

    expect(document.activeElement).toBe(page.search)
  })

  it('does nothing while the focused card is still in the page', () => {
    const { result } = renderHook(() => useFocusKeeper({ current: page.canvas }))
    page.card.focus()
    act(() => result.current.onFocusCapture(focusEvent(page.card)))

    act(() => result.current.keepFocus())

    expect(document.activeElement).toBe(page.card)
  })
})
