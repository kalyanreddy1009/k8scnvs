// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useRef, useState } from 'react'
import type { ChangeEvent, RefObject } from 'react'
import { ChevronDown, FileArchive, FileCode2, FolderUp, LayoutTemplate, Moon, PanelLeftOpen, Search, Sun, Upload, X } from 'lucide-react'
import { selectNotSavedSecretFiles, useWorkspaceStore } from '../store/workspace'
import type { FilesSnapshot, PersistenceStatus } from '../store/workspace'
import { BrandMark } from './BrandMark'
import { ExportMenu } from './ExportMenu'
import { FileDropZone } from './FileDropZone'
import { Menu, MenuItem } from './Menu'
import { ProjectDialog } from './ProjectDialog'
import { PALETTE_SHORTCUT } from './shortcuts'
import { filesKey, useManifestImport } from './useManifestImport'
import type { ImportUndo, TopBarNotice } from './useManifestImport'
import type { Theme } from './useTheme'

const persistenceText: Record<PersistenceStatus, string> = {
  disabled: 'Not saved',
  loading: 'Saving…',
  saving: 'Saving…',
  saved: 'Saved locally',
  'not-saved': 'Not saved',
  conflict: 'Save conflict',
  error: 'Storage unavailable',
  unavailable: 'Storage unavailable',
}

/** Actions that live in the top bar and that the command palette can also start. */
export interface TopBarActions {
  importYaml: () => void
  importFolder: () => void
  importZip: () => void
  openExport: () => void
  manageProjects: () => void
}

interface TopBarProps {
  theme: Theme
  onToggleTheme: () => void
  /** Only true where dropped files belong in the project: never on pages that take credentials. */
  acceptsDrops?: boolean
  onOpenExplorer?: () => void
  explorerTriggerRef?: RefObject<HTMLButtonElement | null>
  onOpenPalette: () => void
  onBrowseExamples: () => void
  actionsRef?: RefObject<TopBarActions | null>
}

export function TopBar({
  theme, onToggleTheme, acceptsDrops = false, onOpenExplorer, explorerTriggerRef, onOpenPalette, onBrowseExamples, actionsRef,
}: TopBarProps) {
  const yamlInputRef = useRef<HTMLInputElement>(null)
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

  const showNotice = useCallback((next: TopBarNotice | null) => {
    setNotice(next)
    if (next?.undo) setUndo(next.undo)
  }, [])
  const { importing, importYaml, importFiles, importZip, importDropped } = useManifestImport(showNotice)
  const setNoticeText = useCallback((text: string | null) => setNotice(text === null ? null : { text }), [])
  const canUndo = useWorkspaceStore((state) => undo !== null && filesKey(state) === undo.importedKey)

  const setActions = useCallback((header: HTMLElement | null) => {
    if (!actionsRef) return
    actionsRef.current = header && {
      importYaml: () => yamlInputRef.current?.click(),
      importFolder: () => folderInputRef.current?.click(),
      importZip: () => zipInputRef.current?.click(),
      openExport: () => {
        const menuButton = header.querySelector<HTMLElement>('.export-menu > summary')
        menuButton?.focus()
        menuButton?.click()
      },
      manageProjects: () => setProjectsOpen(true),
    }
  }, [actionsRef])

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

  const nextTheme = theme === 'dark' ? 'light' : 'dark'
  const ThemeIcon = theme === 'dark' ? Sun : Moon
  return (
    <header className="topbar" ref={setActions}>
      <div className="brand">
        <BrandMark size={26} />
        <span className="brand-name">k8scnvs</span>
      </div>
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
        <ChevronDown size={13} aria-hidden="true" />
        <span className="project-file">{fileName}</span>
        <span className="visually-hidden">Manage saved projects</span>
      </button>
      <span className={`persistence-status ${persistenceStatus}`} title={persistenceError ?? 'Your work is kept in this browser and never uploaded.'}>
        {persistenceText[persistenceStatus]}
      </span>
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
        <button className="palette-trigger" type="button" onClick={onOpenPalette} aria-label={`Search ${PALETTE_SHORTCUT}`} title="Search resources, pages and actions">
          <Search size={15} aria-hidden="true" />
          {/* The space keeps the visible text and the spoken name the same. */}
          <span>Search</span>{' '}
          <kbd>{PALETTE_SHORTCUT}</kbd>
        </button>
        <Menu label={importing ? 'Importing…' : 'Import files'} text={importing ? 'Importing…' : 'Import'} icon={Upload} className="import-menu" busy={importing}>
          <MenuItem label="YAML file" name="Import YAML file" icon={FileCode2} disabled={importing} onSelect={() => yamlInputRef.current?.click()} />
          <MenuItem label="Folder" name="Import Folder" icon={FolderUp} disabled={importing} onSelect={() => folderInputRef.current?.click()} />
          <MenuItem label="ZIP archive" name="Import ZIP archive" icon={FileArchive} disabled={importing} onSelect={() => zipInputRef.current?.click()} />
          <div className="menu-section">New project</div>
          <MenuItem label="Example projects" icon={LayoutTemplate} onSelect={onBrowseExamples} />
          <p className="menu-note">You can also drop files anywhere on the Studio page.</p>
        </Menu>
        <input
          ref={yamlInputRef}
          className="visually-hidden"
          tabIndex={-1}
          type="file"
          accept=".yaml,.yml"
          aria-label="Choose a YAML manifest to import"
          onChange={(event) => chooseFiles(event, ([file]) => importYaml(file!))}
        />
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
        <input
          ref={zipInputRef}
          className="visually-hidden"
          tabIndex={-1}
          type="file"
          accept=".zip,application/zip"
          aria-label="Choose a ZIP archive to import"
          onChange={(event) => chooseFiles(event, ([file]) => importZip(file!))}
        />
        <ExportMenu theme={theme} onNotice={setNoticeText} />
        <button
          className="icon-button"
          type="button"
          onClick={onToggleTheme}
          aria-label={`Switch to ${nextTheme} theme`}
          title={`Switch to ${nextTheme} theme`}
        >
          <ThemeIcon size={17} aria-hidden="true" />
        </button>
      </div>
      <FileDropZone enabled={acceptsDrops} onDrop={(files, hasFolder) => void importDropped(files, hasFolder)} />
      <ProjectDialog
        open={projectsOpen}
        onClose={() => setProjectsOpen(false)}
        onBrowseExamples={() => { setProjectsOpen(false); onBrowseExamples() }}
      />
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
