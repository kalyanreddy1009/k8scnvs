// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from 'react'
import { Plus, Trash2, X } from 'lucide-react'
import { availableName } from './projectNames'
import { selectNotSavedSecretFiles, useWorkspaceStore } from '../store/workspace'

export function ProjectDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const projectId = useWorkspaceStore((state) => state.projectId)
  const projectName = useWorkspaceStore((state) => state.projectName)
  const availableProjects = useWorkspaceStore((state) => state.availableProjects)
  const variants = useWorkspaceStore((state) => state.variants)
  const activeVariantId = useWorkspaceStore((state) => state.activeVariantId)
  const secretPersistenceOptIn = useWorkspaceStore((state) => state.secretPersistenceOptIn)
  const persistenceError = useWorkspaceStore((state) => state.persistenceError)
  const persistenceStatus = useWorkspaceStore((state) => state.persistenceStatus)
  const viewMode = useWorkspaceStore((state) => state.viewMode)
  const dirty = useWorkspaceStore((state) => state.dirty)
  const secretNotSaved = useWorkspaceStore((state) => selectNotSavedSecretFiles(state).length > 0)
  const renameProject = useWorkspaceStore((state) => state.renameProject)
  const createProject = useWorkspaceStore((state) => state.createProject)
  const openProject = useWorkspaceStore((state) => state.openProject)
  const deleteProject = useWorkspaceStore((state) => state.deleteProject)
  const createVariant = useWorkspaceStore((state) => state.createVariant)
  const activateVariant = useWorkspaceStore((state) => state.activateVariant)
  const setSecretPersistenceOptIn = useWorkspaceStore((state) => state.setSecretPersistenceOptIn)
  const persistNow = useWorkspaceStore((state) => state.persistNow)
  const [name, setName] = useState(projectName)
  const [variantName, setVariantName] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open && !dialog.open) {
      setName(projectName)
      dialog.showModal()
    }
    if (!open && dialog.open) dialog.close()
  }, [open, projectName])

  function confirmProjectLeave(): boolean {
    if (!dirty && !secretNotSaved) return true
    return window.confirm('Leave this project with unsaved or not-saved source? Download blocked Secret source first, or continue explicitly.')
  }

  async function run(action: () => Promise<void>, close = false) {
    setBusy(true)
    try {
      await action()
      if (close && !useWorkspaceStore.getState().persistenceError) onClose()
    } finally {
      setBusy(false)
    }
  }

  const otherProjectNames = availableProjects.filter((project) => project.id !== projectId).map((project) => project.name)

  return (
    <dialog
      className="project-dialog"
      ref={dialogRef}
      aria-label="Saved projects"
      onCancel={(event) => { event.preventDefault(); onClose() }}
      onClose={onClose}
    >
      <div className="dialog-heading">
        <div>
          <span className="eyebrow">Local workspace</span>
          <h2>Saved projects</h2>
        </div>
        <button className="icon-button" type="button" onClick={onClose} aria-label="Close saved projects">
          <X size={17} aria-hidden="true" />
        </button>
      </div>

      <label className="dialog-field">
        <span>Project name</span>
        <input value={name} onChange={(event) => setName(event.target.value)} disabled={busy} />
      </label>
      <div className="dialog-actions">
        <button className="button secondary" type="button" disabled={busy || !name.trim()} onClick={() => renameProject(availableName(name, otherProjectNames))}>
          Rename current project
        </button>
        <button className="button primary" type="button" disabled={busy || !name.trim()} onClick={() => { if (confirmProjectLeave()) void run(() => createProject(availableName(name, [projectName, ...otherProjectNames])), true) }}>
          <Plus size={15} aria-hidden="true" /> Create new project
        </button>
      </div>

      <section className="dialog-section">
        <h3>Projects on this browser</h3>
        {availableProjects.length === 0 ? <p>No saved projects yet.</p> : (
          <div className="saved-project-list">
            {availableProjects.map((project) => (
              <div className="saved-project-row" key={project.id}>
                <span>{project.name}</span>
                {project.id === projectId ? <span className="current-project">Open now</span> : (
                  <button className="button secondary compact-button" type="button" disabled={busy} onClick={() => { if (confirmProjectLeave()) void run(() => openProject(project.id), true) }}>
                    Open {project.name}
                  </button>
                )}
                <button
                  className="icon-button compact"
                  type="button"
                  aria-label={`Delete ${project.name}`}
                  disabled={busy}
                  onClick={() => {
                    if (!window.confirm(`Delete ${project.name} from this browser? This cannot be undone.`)) return
                    void run(() => deleteProject(project.id))
                  }}
                >
                  <Trash2 size={15} aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="dialog-section">
        <h3>Variants</h3>
        <div className="variant-list" aria-label="Project variants">
          {variants.map((variant) => (
            <button
              className={`button secondary compact-button${variant.id === activeVariantId ? ' active' : ''}`}
              key={variant.id}
              type="button"
              aria-pressed={variant.id === activeVariantId}
              onClick={() => activateVariant(variant.id)}
            >
              {variant.name}
            </button>
          ))}
        </div>
        <div className="variant-create">
          <label className="dialog-field">
            <span>New variant name</span>
            <input value={variantName} onChange={(event) => setVariantName(event.target.value)} />
          </label>
          <button className="button secondary" type="button" disabled={!variantName.trim()} onClick={() => { createVariant(variantName); setVariantName('') }}>
            Create variant
          </button>
        </div>
      </section>

      <section className="dialog-section secret-storage-setting">
        <label>
          <input
            type="checkbox"
            checked={secretPersistenceOptIn}
            disabled={busy}
            onChange={(event) => {
              const enabled = event.target.checked
              const message = enabled
                ? 'Store raw Secret values in this browser\'s IndexedDB? This is not encrypted credential storage.'
                : 'Revoke Secret persistence and delete stored Secret source from this project? In-memory source remains available.'
              if (!window.confirm(message)) return
              void run(() => setSecretPersistenceOptIn(enabled))
            }}
          />
          <span>Persist raw Secret source in this browser</span>
        </label>
        <p>Off by default. Secret-containing files and the project show Not saved while other files continue to save. Revoking opt-in removes stored Secret source.</p>
      </section>

      {persistenceError && (
        <div className="persistence-error" role="alert">
          <span>{persistenceError}</span>
          <button className="button secondary compact-button" type="button" onClick={() => void persistNow()}>Retry save</button>
        </div>
      )}
      <p className="dialog-status">Storage status: {persistenceStatus}. View mode: {viewMode}.</p>
    </dialog>
  )
}
