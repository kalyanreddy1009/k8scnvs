// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Pencil, Trash2 } from 'lucide-react'
import { useWorkspaceStore } from '../store/workspace'

/** Rename and delete for the open file. Render with the file id as `key` so edits never carry over. */
export function FileActions() {
  const fileId = useWorkspaceStore((state) => state.activeFileId)
  const fileName = useWorkspaceStore((state) => state.fileName)
  const onlyFile = useWorkspaceStore((state) => state.files.length === 1)
  const removeFile = useWorkspaceStore((state) => state.removeFile)
  const renameFile = useWorkspaceStore((state) => state.renameFile)
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const renameButtonRef = useRef<HTMLButtonElement>(null)
  const wasEditing = useRef(false)
  const editing = draft !== null

  useEffect(() => {
    if (editing) {
      const input = inputRef.current
      input?.focus()
      input?.setSelectionRange(input.value.lastIndexOf('/') + 1, input.value.lastIndexOf('.'))
    } else if (wasEditing.current) {
      renameButtonRef.current?.focus()
    }
    wasEditing.current = editing
  }, [editing])

  function stopEditing() {
    setDraft(null)
    setError(null)
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    const problem = renameFile(fileId, draft ?? '')
    if (problem) setError(problem)
    else stopEditing()
  }

  function confirmDelete() {
    if (!window.confirm(`Delete ${fileName} from this project? This cannot be undone.`)) return
    removeFile(fileId)
    window.requestAnimationFrame(() => {
      document.querySelector<HTMLElement>('.file-tabs [aria-selected="true"]')?.focus()
    })
  }

  if (editing) {
    return (
      <form
        className="file-rename"
        onSubmit={submit}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return
          event.stopPropagation()
          stopEditing()
        }}
      >
        <input
          ref={inputRef}
          value={draft}
          aria-label="File name"
          aria-invalid={error !== null}
          aria-describedby={error ? 'file-rename-error' : undefined}
          spellCheck={false}
          autoComplete="off"
          onChange={(event) => { setDraft(event.target.value); setError(null) }}
        />
        <button className="button primary compact-button" type="submit">Rename</button>
        <button className="button secondary compact-button" type="button" onClick={stopEditing}>Cancel</button>
        {error && <span id="file-rename-error" className="file-rename-error" role="alert">{error}</span>}
      </form>
    )
  }

  return (
    <>
      <button ref={renameButtonRef} className="icon-button compact" type="button" onClick={() => setDraft(fileName)} aria-label={`Rename ${fileName}`} title="Rename file">
        <Pencil size={14} aria-hidden="true" />
      </button>
      <button
        className="icon-button compact"
        type="button"
        onClick={confirmDelete}
        disabled={onlyFile}
        aria-label={`Delete ${fileName}`}
        title={onlyFile ? 'A project needs at least one file' : 'Delete file'}
      >
        <Trash2 size={14} aria-hidden="true" />
      </button>
    </>
  )
}
