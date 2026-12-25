// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Gives focus back to the element that opened a dialog. If that element is gone or
 * cannot take focus, the fallback gets it instead.
 */
export function restoreFocus(target: Element | null, fallback: () => HTMLElement | null) {
  if (target instanceof HTMLElement && target !== document.body && target.isConnected) target.focus()
  if (document.activeElement && document.activeElement !== document.body) return
  fallback()?.focus()
}
