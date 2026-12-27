// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useRef } from 'react'
import type { FocusEvent, RefObject } from 'react'

const CARD_SELECTOR = '.react-flow__node'

/**
 * Moves focus to the canvas when the card that had it leaves the page, so keyboard users
 * do not fall back to the top of the document. Cards outside the screen are not in the page.
 */
export function useFocusKeeper(canvasRef: RefObject<HTMLElement | null>) {
  const focusedCardRef = useRef<Element | null>(null)

  const onFocusCapture = useCallback((event: FocusEvent<HTMLElement>) => {
    const target = event.target
    focusedCardRef.current = target instanceof Element ? target.closest(CARD_SELECTOR) : null
  }, [])

  const keepFocus = useCallback(() => {
    const card = focusedCardRef.current
    if (!card || card.isConnected) return
    const active = document.activeElement
    if (active !== document.body && active !== null) return
    focusedCardRef.current = null
    canvasRef.current?.focus({ preventScroll: true })
  }, [canvasRef])

  return { onFocusCapture, keepFocus }
}
