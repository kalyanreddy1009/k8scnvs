// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react'
import { Upload } from 'lucide-react'

function carriesFiles(event: DragEvent): boolean {
  return event.dataTransfer?.types.includes('Files') ?? false
}

/**
 * Accepts files dropped anywhere on the page. While disabled it still cancels the drop, so the
 * browser never leaves the app to open the file. Pages that handle credentials must stay disabled.
 */
export function FileDropZone({ enabled, onDrop }: {
  enabled: boolean
  onDrop: (files: File[], hasFolder: boolean) => void
}) {
  const [dragging, setDragging] = useState(false)

  useEffect(() => {
    const handleDragOver = (event: DragEvent) => {
      if (!carriesFiles(event)) return
      event.preventDefault()
      event.stopPropagation()
      const accepts = enabled && document.querySelector('dialog:modal') === null
      event.dataTransfer!.dropEffect = accepts ? 'copy' : 'none'
      setDragging(accepts)
    }
    const handleDragLeave = (event: DragEvent) => {
      if (event.relatedTarget === null) setDragging(false)
    }
    const handleDrop = (event: DragEvent) => {
      if (!carriesFiles(event)) return
      event.preventDefault()
      event.stopPropagation()
      setDragging(false)
      if (!enabled || document.querySelector('dialog:modal') !== null) return
      const transfer = event.dataTransfer!
      const hasFolder = Array.from(transfer.items).some((item) => item.webkitGetAsEntry?.()?.isDirectory === true)
      onDrop(Array.from(transfer.files), hasFolder)
    }
    // Capture: the YAML editor has its own drop handling, which would paste the file name instead.
    window.addEventListener('dragover', handleDragOver, true)
    window.addEventListener('dragleave', handleDragLeave, true)
    window.addEventListener('drop', handleDrop, true)
    return () => {
      window.removeEventListener('dragover', handleDragOver, true)
      window.removeEventListener('dragleave', handleDragLeave, true)
      window.removeEventListener('drop', handleDrop, true)
    }
  }, [enabled, onDrop])

  if (!dragging) return null
  return (
    <div className="file-drop-zone" aria-hidden="true">
      <div>
        <Upload size={22} />
        <strong>Drop to open</strong>
        <span>YAML files or one ZIP archive</span>
      </div>
    </div>
  )
}
