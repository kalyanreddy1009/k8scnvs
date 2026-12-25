// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { exampleProjects } from '../examples/catalog'
import { EXAMPLE_FAILED, EXAMPLE_SAVE_FAILED, openExample } from '../examples/openExample'
import type { ExampleProject } from '../examples/types'
import { GraphThumbnail } from './GraphThumbnail'
import { restoreFocus } from './restoreFocus'

export function ExampleGallery({ onClose, onOpened }: { onClose: () => void; onOpened: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [opening, setOpening] = useState(false)
  const [problem, setProblem] = useState<'failed' | 'save-failed' | null>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    // Remembered before the dialog takes focus, so closing it gives focus back to the opener.
    const opener = document.activeElement
    if (!dialog.open) dialog.showModal()
    return () => {
      if (dialog.open) dialog.close()
      // A hidden opener (a control that is off screen at this width) cannot take focus, so the Import menu gets it.
      const visible = opener instanceof HTMLElement && opener.getClientRects().length > 0
      restoreFocus(visible ? opener : null, () => document.querySelector<HTMLElement>('.import-menu > summary'))
    }
  }, [])

  async function choose(example: ExampleProject) {
    setOpening(true)
    setProblem(null)
    const result = await openExample(example).catch((): 'failed' => 'failed')
    setOpening(false)
    if (result === 'failed' || result === 'save-failed') setProblem(result)
    if (result === 'opened') onOpened()
  }

  return (
    <dialog
      className="example-gallery"
      ref={dialogRef}
      aria-labelledby="example-gallery-title"
      onCancel={(event) => { event.preventDefault(); onClose() }}
    >
      <div className="dialog-heading">
        <div>
          <h2 id="example-gallery-title">Example projects</h2>
          <p>Each one opens as a new project. The one you have open stays saved.</p>
        </div>
        <button className="icon-button" type="button" onClick={onClose} aria-label="Close example projects">
          <X size={17} aria-hidden="true" />
        </button>
      </div>
      <ul className="example-list">
        {exampleProjects.map((example) => (
          <li key={example.id}>
            <button type="button" disabled={opening} onClick={() => void choose(example)}>
              <GraphThumbnail files={example.files} />
              <span className="example-copy" id={`example-${example.id}`}>
                <strong>{example.title}</strong>
                <span>{example.summary}</span>
                <small>{example.teaches.join(' · ')}</small>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {problem && (
        <p className="example-error" role="alert">
          {problem === 'save-failed' ? EXAMPLE_SAVE_FAILED : EXAMPLE_FAILED}
        </p>
      )}
    </dialog>
  )
}
