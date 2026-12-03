import { useRef, useState } from 'react'
import type { ChangeEvent, RefObject } from 'react'
import {
  Box,
  Download,
  Laptop,
  Moon,
  PanelLeftOpen,
  Sun,
  Upload,
  X,
} from 'lucide-react'
import { DEFAULT_FILE_NAME, useWorkspaceStore } from '../store/workspace'

const MAX_FILE_SIZE = 1024 * 1024

interface TopBarProps {
  theme: 'dark' | 'light'
  onToggleTheme: () => void
  onOpenExplorer?: () => void
  explorerTriggerRef?: RefObject<HTMLButtonElement | null>
}

export function TopBar({ theme, onToggleTheme, onOpenExplorer, explorerTriggerRef }: TopBarProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  const fileName = useWorkspaceStore((state) => state.fileName)
  const importSource = useWorkspaceStore((state) => state.importSource)
  const source = useWorkspaceStore((state) => state.source)
  const dirty = useWorkspaceStore((state) => state.dirty)
  const markSaved = useWorkspaceStore((state) => state.markSaved)

  async function handleImport(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return

    if (!/\.ya?ml$/i.test(file.name)) {
      setNotice('Choose a .yaml or .yml file.')
      return
    }
    if (file.size > MAX_FILE_SIZE) {
      setNotice('Import is limited to YAML files of 1 MiB or less.')
      return
    }
    if (dirty && !window.confirm(`Replace unsaved changes with ${file.name}?`)) {
      return
    }

    setImporting(true)
    setNotice(null)
    try {
      const text = await file.text()
      importSource(file.name, text)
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

  function handleDownload() {
    setNotice(null)
    let objectUrl: string | null = null
    try {
      const blob = new Blob([source], { type: 'application/yaml;charset=utf-8' })
      objectUrl = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = objectUrl
      anchor.download = fileName.split('/').pop() || 'manifest.yaml'
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      markSaved()
    } catch (error) {
      setNotice(
        error instanceof Error
          ? `Download failed: ${error.message}`
          : 'Download failed.',
      )
    } finally {
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }

  return (
    <header className="topbar">
      <div className="brand" aria-label="KubeCanvas">
        <span className="brand-mark" aria-hidden="true">
          <Box size={19} strokeWidth={1.8} />
        </span>
        <span className="brand-name">KubeCanvas</span>
      </div>
      <div className="topbar-divider" />
      <div className="project-identity">
        <span className="project-name">
          {fileName === DEFAULT_FILE_NAME ? 'Boutique storefront' : 'Local project'}
        </span>
        <span className="project-file">{fileName}</span>
      </div>
      <div className="topbar-statuses">
        <span className="mode-badge">Design mode</span>
        <span className="local-status">
          <Laptop size={14} aria-hidden="true" />
          Local only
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
        <button
          className="button secondary download-button"
          type="button"
          aria-label="Download current YAML"
          onClick={handleDownload}
        >
          <Download size={15} aria-hidden="true" />
          <span>Download YAML</span>
        </button>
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
