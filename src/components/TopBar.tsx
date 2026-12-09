// SPDX-License-Identifier: AGPL-3.0-only
import { startTransition, useRef, useState } from 'react'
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
import { ProjectDialog } from './ProjectDialog'
import { ExportMenu } from './ExportMenu'
import { downloadBlob } from '../exporters/download'
import { sourceMayContainSecret } from '../persistence/secrets'

const MAX_FILE_SIZE = 1024 * 1024

interface TopBarProps {
  theme: 'dark' | 'light'
  onToggleTheme: () => void
  onOpenExplorer?: () => void
  explorerTriggerRef?: RefObject<HTMLButtonElement | null>
}

export function TopBar({ theme, onToggleTheme, onOpenExplorer, explorerTriggerRef }: TopBarProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const folderInputRef = useRef<HTMLInputElement>(null)
  const zipInputRef = useRef<HTMLInputElement>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  const [projectsOpen, setProjectsOpen] = useState(false)
  const fileName = useWorkspaceStore((state) => state.fileName)
  const projectName = useWorkspaceStore((state) => state.projectName)
  const workspaceRevision = useWorkspaceStore((state) => state.workspaceRevision)
  const persistenceStatus = useWorkspaceStore((state) => state.persistenceStatus)
  const persistenceError = useWorkspaceStore((state) => state.persistenceError)
  const secretNotSaved = useWorkspaceStore((state) => selectNotSavedSecretFiles(state).length > 0)
  const importSource = useWorkspaceStore((state) => state.importSource)
  const importFiles = useWorkspaceStore((state) => state.importFiles)
  const source = useWorkspaceStore((state) => state.source)
  const dirty = useWorkspaceStore((state) => state.dirty)
  const markSaved = useWorkspaceStore((state) => state.markSaved)

  function workspaceChangedSince(revision: number): boolean {
    if (useWorkspaceStore.getState().workspaceRevision === revision) return false
    setNotice('Import cancelled because the workspace changed while reading. Your newer edits were preserved; retry the import.')
    return true
  }

  async function handleImport(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const revision = workspaceRevision

    if (!/\.ya?ml$/i.test(file.name)) {
      setNotice('Choose a .yaml or .yml file.')
      return
    }
    if (file.size > MAX_FILE_SIZE) {
      setNotice('Import is limited to YAML files of 1 MiB or less.')
      return
    }
    if ((dirty || secretNotSaved) && !window.confirm(`Replace unsaved changes with ${file.name}?`)) {
      return
    }

    setImporting(true)
    setNotice(null)
    try {
      const text = await file.text()
      if (workspaceChangedSince(revision)) return
      startTransition(() => importSource(file.name, text))
    } catch (error) {
      setNotice(
        error instanceof Error
          ? `Could not read ${file.name}: ${error.message}`
          : `Could not read ${file.name}.`,
      )
    } finally {
      setImporting(false)
    }
  }

  async function handleFolderImport(event: ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.target.files ?? [])
    event.target.value = ''
    if (selected.length === 0) return
    const revision = workspaceRevision
    if ((dirty || secretNotSaved) && !window.confirm('Replace unsaved changes with this folder?')) return
    setImporting(true)
    setNotice(null)
    try {
      const { readFolderFiles } = await import('../ingestion/archives')
      const files = await readFolderFiles(selected)
      if (workspaceChangedSince(revision)) return
      startTransition(() => importFiles(files))
      setNotice(`Imported ${files.length} YAML files from the folder.`)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not import the folder.')
    } finally {
      setImporting(false)
    }
  }

  async function handleZipImport(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const revision = workspaceRevision
    if (!/\.zip$/i.test(file.name)) {
      setNotice('Choose a .zip archive.')
      return
    }
    if (file.size > 10 * 1024 * 1024) {
      setNotice('ZIP archive: compressed input exceeds 10 MiB.')
      return
    }
    if ((dirty || secretNotSaved) && !window.confirm(`Replace unsaved changes with ${file.name}?`)) return
    setImporting(true)
    setNotice(null)
    try {
      const [{ readZipArchive }, bytes] = await Promise.all([
        import('../ingestion/archives'),
        file.arrayBuffer(),
      ])
      const files = await readZipArchive(new Uint8Array(bytes))
      if (workspaceChangedSince(revision)) return
      startTransition(() => importFiles(files))
      setNotice(`Imported ${files.length} YAML files from ${file.name}.`)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : `Could not import ${file.name}.`)
    } finally {
      setImporting(false)
    }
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
      setNotice(
        error instanceof Error
          ? `Download failed: ${error.message}`
          : 'Download failed.',
      )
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
      <button className="project-identity project-button" type="button" onClick={() => setProjectsOpen(true)}>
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
          aria-label="Import YAML manifest"
          onClick={() => inputRef.current?.click()}
          disabled={importing}
        >
          <Upload size={15} aria-hidden="true" />
          <span>{importing ? 'Importing…' : 'Import YAML'}</span>
        </button>
        <input
          ref={inputRef}
          className="visually-hidden"
          type="file"
          accept=".yaml,.yml"
          aria-label="Choose a YAML manifest to import"
          onChange={(event) => void handleImport(event)}
        />
        <button className="button secondary folder-import-button" type="button" aria-label="Import folder" onClick={() => folderInputRef.current?.click()} disabled={importing}>
          <FolderUp size={15} aria-hidden="true" />
          <span>Import folder</span>
        </button>
        <input
          ref={folderInputRef}
          className="visually-hidden"
          type="file"
          accept=".yaml,.yml"
          aria-label="Choose a folder to import"
          webkitdirectory=""
          multiple
          onChange={(event) => void handleFolderImport(event)}
        />
        <button className="button secondary zip-import-button" type="button" aria-label="Import ZIP" onClick={() => zipInputRef.current?.click()} disabled={importing}>
          <FileArchive size={15} aria-hidden="true" />
          <span>Import ZIP</span>
        </button>
        <input
          ref={zipInputRef}
          className="visually-hidden"
          type="file"
          accept=".zip,application/zip"
          aria-label="Choose a ZIP archive to import"
          onChange={(event) => void handleZipImport(event)}
        />
        <button
          className="button secondary download-button"
          type="button"
          aria-label="Download YAML (current manifest)"
          onClick={handleDownload}
        >
          <Download size={15} aria-hidden="true" />
          <span>Download YAML</span>
        </button>
        <ExportMenu theme={theme} onNotice={setNotice} />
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
      <ProjectDialog open={projectsOpen} onClose={() => setProjectsOpen(false)} />
      {notice && (
        <div className="topbar-notice" role="alert">
          <span>{notice}</span>
          <button
            className="icon-button compact"
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Dismiss notification"
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>
      )}
    </header>
  )
}
