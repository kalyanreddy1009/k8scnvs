// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'
import { ProjectExplorer } from './ProjectExplorer'

/** The project explorer for windows too narrow to show it beside the diagram. */
export function MobileExplorerDialog({ open, onClose, triggerRef }: {
  open: boolean
  onClose: () => void
  triggerRef: RefObject<HTMLButtonElement | null>
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const wasOpen = useRef(false)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open) {
      if (!dialog.open) {
        dialog.showModal()
        dialog.querySelector('input')?.focus()
      }
      wasOpen.current = true
      return
    }
    if (!wasOpen.current) return
    wasOpen.current = false
    if (dialog.open) dialog.close()
    triggerRef.current?.focus()
  }, [open, triggerRef])

  return (
    <dialog
      ref={dialogRef}
      className="mobile-explorer-dialog"
      aria-label="Project and resource explorer"
      onCancel={(event) => { event.preventDefault(); onClose() }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        onClose()
      }}
    >
      {open && <ProjectExplorer onCollapse={onClose} onChoose={onClose} />}
    </dialog>
  )
}
