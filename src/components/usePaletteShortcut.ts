// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect } from 'react'

/** Opens the command palette with Ctrl+K or Cmd+K. */
export function usePaletteShortcut(onOpen: () => void): void {
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'k' || event.altKey || event.shiftKey || event.ctrlKey === event.metaKey) return
      if (document.querySelector('dialog[open]')) return
      // Capture first, so the YAML editor does not start its own Ctrl+K sequence. Its Ctrl+K commands stay in its command list (F1).
      event.preventDefault()
      event.stopPropagation()
      onOpen()
    }
    document.addEventListener('keydown', handleKey, true)
    return () => document.removeEventListener('keydown', handleKey, true)
  }, [onOpen])
}
