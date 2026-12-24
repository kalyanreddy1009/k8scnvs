// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useRef, useState } from 'react'
import type { ChangeEvent, RefObject } from 'react'
import {
  Box,
  Download,
  FileArchive,
  FolderUp,
  Laptop,
  Moon,
  PanelLeftOpen,
  Sun,
  Upload,
  X,
} from 'lucide-react'
import { selectNotSavedSecretFiles, useWorkspaceStore } from '../store/workspace'
import type { FilesSnapshot } from '../store/workspace'
import { ProjectDialog } from './ProjectDialog'
import { ExportMenu } from './ExportMenu'
import { FileDropZone } from './FileDropZone'
import { filesKey, useManifestImport } from './useManifestImport'
import type { ImportUndo, TopBarNotice } from './useManifestImport'
import { downloadBlob } from '../exporters/download'
import { sourceMayContainSecret } from '../persistence/secrets'

interface TopBarProps {
  theme: 'dark' | 'light'
  onToggleTheme: () => void
  /** Only true where dropped files belong in the project: never on pages that take credentials. */
  acceptsDrops?: boolean
  onOpenExplorer?: () => void
  explorerTriggerRef?: RefObject<HTMLButtonElement | null>
}

export function TopBar({ theme, onToggleTheme, acceptsDrops = false, onOpenExplorer, explorerTriggerRef }: TopBarProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const folderInputRef = useRef<HTMLInputElement>(null)
  const zipInputRef = useRef<HTMLInputElement>(null)
  const [notice, setNotice] = useState<TopBarNotice | null>(null)
  // Kept apart from the notice, so a later message about something else does not take Undo away.
  const [undo, setUndo] = useState<ImportUndo | null>(null)
  const [projectsOpen, setProjectsOpen] = useState(false)
  const fileName = useWorkspaceStore((state) => state.fileName)
  const projectName = useWorkspaceStore((state) => state.projectName)
  // A withheld Secret stays "Not saved" during a save, or the label would blink on every edit.
  const persistenceStatus = useWorkspaceStore((state) => (
    state.persistenceStatus === 'saving' && selectNotSavedSecretFiles(state).length > 0 ? 'not-saved' : state.persistenceStatus
  ))
  const persistenceError = useWorkspaceStore((state) => state.persistenceError)
  const source = useWorkspaceStore((state) => state.source)
  const markSaved = useWorkspaceStore((state) => state.markSaved)

  const showNotice = useCallback((next: TopBarNotice | null) => {
    setNotice(next)
    if (next?.undo) setUndo(next.undo)
  }, [])
  const { importing, importYaml, importFiles, importZip, importDropped } = useManifestImport(showNotice)
  const setNoticeText = useCallback((text: string | null) => setNotice(text === null ? null : { text }), [])
  const canUndo = useWorkspaceStore((state) => undo !== null && filesKey(state) === undo.importedKey)

  function chooseFiles(event: ChangeEvent<HTMLInputElement>, importChosen: (files: File[]) => Promise<void>) {
    const chosen = Array.from(event.target.files ?? [])
    event.target.value = ''
    if (chosen.length > 0) void importChosen(chosen)
  }

  function undoImport(snapshot: FilesSnapshot) {
    useWorkspaceStore.getState().restoreFiles(snapshot)
    setUndo(null)
    setNotice({ text: 'Import undone. Your previous files are back.' })
  }

  function handleDownload() {
    setNotice(null)
    if (sourceMayContainSecret(source) && !window.confirm(
      'This YAML export includes the original manifest source and Secret values. Download the sensitive source?',
    )) return
    try {
      downloadBlob(
        new Blob([source], { type: 'application/yaml;charset=utf-8' }),
        fileName.split('/').pop() || 'manifest.yaml',
      )
      markSaved()
    } catch (error) {
      setNotice({ text: error instanceof Error ? `Download failed: ${error.message}` : 'Download failed.' })
    }
  }

  return (
    <header className="topbar">
      <div className="brand">
        <span className="brand-mark" aria-hidden="true">
          <Box size={19} strokeWidth={1.8} />
        </span>
        <span className="brand-name">k8scnvs</span>
      </div>
      <div className="topbar-divider" />
      <button
        className="project-identity project-button"
        type="button"
        onClick={(event) => {
          // Safari does not focus a clicked button, so the dialog would have nowhere to return focus.
          event.currentTarget.focus()
          setProjectsOpen(true)
        }}
      >
        <span className="project-name">{projectName}</span>
        <span className="project-file">{fileName}</span>
        <span className="visually-hidden">Manage saved projects</span>
      </button>
      <div className="topbar-statuses">
        <span className="mode-badge">Design mode</span>
        <span className="local-status">
          <Laptop size={14} aria-hidden="true" />
          Local only
        </span>
        <span className={`persistence-status ${persistenceStatus}`} title={persistenceError ?? undefined}>
          {persistenceStatus === 'not-saved' ? 'Not saved' : persistenceStatus === 'saved' ? 'Saved locally' : persistenceStatus === 'saving' || persistenceStatus === 'loading' ? 'Saving…' : persistenceStatus === 'conflict' ? 'Save conflict' : persistenceStatus === 'error' || persistenceStatus === 'unavailable' ? 'Storage unavailable' : 'Not saved'}
        </span>
      </div>
      <div className="topbar-actions">
        {onOpenExplorer && (
          <button
            ref={explorerTriggerRef}
            className="icon-button mobile-explorer-trigger"
            type="button"
            onClick={onOpenExplorer}
            aria-label="Open project explorer"
            title="Open project explorer"
          >
            <PanelLeftOpen size={17} aria-hidden="true" />
          </button>
        )}
        <button
          className="button secondary import-button"
          type="button"
          aria-label="Import YAML manifest" title="Import YAML"
          onClick={() => inputRef.current?.click()}
          disabled={importing}
        >
          <Upload size={15} aria-hidden="true" />
          <span>{importing ? 'Importing…' : 'Import YAML'}</span>
        </button>
        <input
          ref={inputRef}
          className="visually-hidden"
          tabIndex={-1}
          type="file"
          accept=".yaml,.yml"
          aria-label="Choose a YAML manifest to import"
          onChange={(event) => chooseFiles(event, ([file]) => importYaml(file!))}
        />
        <button className="button secondary folder-import-button" type="button" aria-label="Import folder" title="Import folder" onClick={() => folderInputRef.current?.click()} disabled={importing}>
          <FolderUp size={15} aria-hidden="true" />
          <span>Import folder</span>
        </button>
        <input
          ref={folderInputRef}
          className="visually-hidden"
          tabIndex={-1}
          type="file"
          accept=".yaml,.yml"
          aria-label="Choose a folder to import"
          webkitdirectory=""
          multiple
          onChange={(event) => chooseFiles(event, (files) => importFiles(files, 'folder'))}
        />
        <button className="button secondary zip-import-button" type="button" aria-label="Import ZIP" title="Import ZIP" onClick={() => zipInputRef.current?.click()} disabled={importing}>
          <FileArchive size={15} aria-hidden="true" />
          <span>Import ZIP</span>
        </button>
        <input
          ref={zipInputRef}
          className="visually-hidden"
          tabIndex={-1}
          type="file"
          accept=".zip,application/zip"
          aria-label="Choose a ZIP archive to import"
          onChange={(event) => chooseFiles(event, ([file]) => importZip(file!))}
        />
        <button
          className="button secondary download-button"
          type="button"
          aria-label="Download YAML (current manifest)" title="Download YAML"
          onClick={handleDownload}
        >
          <Download size={15} aria-hidden="true" />
          <span>Download YAML</span>
        </button>
        <ExportMenu theme={theme} onNotice={setNoticeText} />
        <button
          className="icon-button"
          type="button"
          onClick={onToggleTheme}
          aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
          title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
        >
          {theme === 'dark' ? (
            <Sun size={17} aria-hidden="true" />
          ) : (
            <Moon size={17} aria-hidden="true" />
          )}
        </button>
      </div>
      <FileDropZone enabled={acceptsDrops} onDrop={(files, hasFolder) => void importDropped(files, hasFolder)} />
      <ProjectDialog open={projectsOpen} onClose={() => setProjectsOpen(false)} />
      {(notice || canUndo) && (
        <div className="topbar-notice" role="alert">
          <span>{notice?.text ?? 'Your previous files were replaced.'}</span>
          {undo && canUndo && (
            <button className="button secondary compact-button" type="button" onClick={() => undoImport(undo.snapshot)}>Undo import</button>
          )}
          <button
            className="icon-button compact"
            type="button"
            onClick={() => { setNotice(null); setUndo(null) }}
            aria-label="Dismiss notification"
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>
      )}
    </header>
  )
}
