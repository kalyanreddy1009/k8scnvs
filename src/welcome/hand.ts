// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Says whether a finger or a mouse button holds the page, also by its scrollbar. While it does, only the hand moves it.
 * onRelease is called when it lets go.
 */
export function watchHand(onRelease: () => void, signal: AbortSignal): () => boolean {
  let held = false
  const hold = () => {
    held = true
  }
  const letGo = () => {
    if (!held) return
    held = false
    onRelease()
  }
  const options = { passive: true, capture: true, signal }
  window.addEventListener('touchstart', hold, options)
  for (const name of ['touchend', 'touchcancel'] as const) {
    window.addEventListener(name, ({ touches }) => {
      if (touches.length === 0) letGo()
    }, options)
  }
  window.addEventListener('mousedown', hold, options)
  window.addEventListener('mouseup', letGo, options)
  // A button that is let go over the scrollbar, or outside the window, says so only when the mouse moves again.
  window.addEventListener('mousemove', ({ buttons }) => {
    if (buttons === 0) letGo()
  }, options)
  return () => held
}
