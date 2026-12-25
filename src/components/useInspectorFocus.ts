// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef } from 'react'
import { useWorkspaceStore } from '../store/workspace'

const STACKED_LAYOUT = '(max-width: 900px)'

/** Escape closes the details panel and puts focus back where it was. Returns whether the panel is open. */
export function useInspectorFocus(): boolean {
  const selectedNodeId = useWorkspaceStore((state) => state.selectedNodeId)
  const selectedEdgeId = useWorkspaceStore((state) => state.selectedEdgeId)
  const clearSelection = useWorkspaceStore((state) => state.clearSelection)
  const returnFocusRef = useRef<HTMLElement | null>(null)
  const open = selectedNodeId !== null || selectedEdgeId !== null
  const selectionKey = `${selectedNodeId ?? ''}|${selectedEdgeId ?? ''}`

  useEffect(() => {
    if (open) {
      returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      const handleEscape = (event: KeyboardEvent) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        clearSelection()
      }
      document.addEventListener('keydown', handleEscape)
      return () => document.removeEventListener('keydown', handleEscape)
    }

    const target = returnFocusRef.current
    returnFocusRef.current = null
    if (!target) return
    const frame = window.requestAnimationFrame(() => target.focus())
    return () => window.cancelAnimationFrame(frame)
  }, [open, clearSelection, selectionKey])

  useEffect(() => {
    // Narrow layouts stack the inspector under the editor, where a new selection would go unseen.
    if (!open || !window.matchMedia?.(STACKED_LAYOUT).matches) return
    document.querySelector('.workspace > .inspector')?.scrollIntoView?.({ block: 'nearest' })
  }, [open, selectionKey])

  return open
}
