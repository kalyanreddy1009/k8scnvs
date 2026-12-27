// SPDX-License-Identifier: AGPL-3.0-only
import { startTransition, useCallback, useState } from 'react'
import { parseYamlDocuments } from '../core/yamlDocuments'
import type { ManifestSource } from '../core'
import { DEFAULT_SOURCE, isBlankYaml, selectNotSavedSecretFiles, useWorkspaceStore } from '../store/workspace'
import type { FilesSnapshot } from '../store/workspace'
import { sourceMayContainSecret } from '../persistence/secrets'
import { MAX_ARCHIVE_BYTES, MAX_FILE_BYTES, formatMiB } from '../core/limits'

const YAML_NAME = /\.ya?ml$/i
const ZIP_NAME = /\.zip$/i
const CHECK_SLICE_MS = 30

export interface ImportUndo {
  snapshot: FilesSnapshot
  importedKey: string
}

export interface TopBarNotice {
  text: string
  undo?: ImportUndo
}

interface ImportRequest {
  confirmText: string
  read: () => Promise<ManifestSource[]>
  describe: (count: number) => string | null
  failure: (error: unknown) => string
}

/** Changes as soon as a file is edited, renamed, added or removed, but not when it is saved. */
export function filesKey(state: { projectId: string; activeVariantId: string; files: Array<{ id: string; revision: number }> }): string {
  return [state.projectId, state.activeVariantId, ...state.files.map((file) => `${file.id}@${file.revision}`)].join('|')
}

/** Changes only with the person's own work. The diagram arranging itself or a new view must not cancel an import. */
function ownWorkKey(): string {
  const state = useWorkspaceStore.getState()
  const movedByHand = state.variants.find((variant) => variant.id === state.activeVariantId)?.layoutRevision ?? 0
  return [filesKey(state), movedByHand, ...state.files.map((file) => file.name)].join('|')
}

const KUBECONFIG_HINT = /\b(?:users|clusters|contexts|current-context)\b/

function hasEntries(list: unknown, detail: string): boolean {
  return Array.isArray(list) && list.some((entry) => typeof entry === 'object' && entry !== null && detail in entry)
}

function isKubeconfigDocument(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false
  const config = value as Record<string, unknown>
  if (hasEntries(config.users, 'user') || hasEntries(config.clusters, 'cluster')) return true
  return config.kind === 'Config' && ['users', 'clusters', 'contexts', 'current-context'].some((key) => key in config)
}

/** Imported files are autosaved, so a kubeconfig must be turned away before it reaches the project. */
export function looksLikeKubeconfig(source: string): boolean {
  if (!KUBECONFIG_HINT.test(source)) return false
  try {
    if (parseYamlDocuments(source).some((document) => isKubeconfigDocument(document.toJS()))) return true
  } catch {
    // Broken YAML can still hold credentials: the text check below decides.
  }
  return /["']?kind["']?\s*:\s*["']?Config\b/.test(source) && /["']?(?:users|clusters|current-context)["']?\s*:/.test(source)
}

/** Checks every file, and lets the page draw and answer in between: a large project takes about a second. */
async function anyKubeconfig(files: ManifestSource[]): Promise<boolean> {
  let sliceEnd = performance.now() + CHECK_SLICE_MS
  for (const { source } of files) {
    if (looksLikeKubeconfig(source)) return true
    // The answer is remembered, so the project's own check of a clean file costs nothing afterwards.
    sourceMayContainSecret(source)
    if (performance.now() < sliceEnd) continue
    await new Promise((resume) => setTimeout(resume, 0))
    sliceEnd = performance.now() + CHECK_SLICE_MS
  }
  return false
}

function snapshotWorthKeeping(): FilesSnapshot | null {
  const { projectId, activeVariantId, files, activeFileId, layout } = useWorkspaceStore.getState()
  const untouched = files.every((file) => file.source === DEFAULT_SOURCE || isBlankYaml(file.source))
  return untouched ? null : { projectId, variantId: activeVariantId, files, activeFileId, layout }
}

export function useManifestImport(setNotice: (notice: TopBarNotice | null) => void) {
  const [importing, setImporting] = useState(false)

  const run = useCallback(async ({ confirmText, read, describe, failure }: ImportRequest) => {
    const before = useWorkspaceStore.getState()
    const workBefore = ownWorkKey()
    const unsaved = before.dirty || selectNotSavedSecretFiles(before).length > 0
    if (unsaved && !window.confirm(confirmText)) return
    setImporting(true)
    setNotice(null)
    try {
      const files = await read()
      const kubeconfigFound = await anyKubeconfig(files)
      if (ownWorkKey() !== workBefore) {
        setNotice({ text: 'Import cancelled because the workspace changed while reading. Your newer edits were preserved; retry the import.' })
        return
      }
      if (kubeconfigFound) {
        setNotice({ text: 'This is a kubeconfig, which holds cluster credentials, so it was not opened or saved. Choose it in Cluster Explorer instead.' })
        return
      }
      const snapshot = snapshotWorthKeeping()
      const replaced = useWorkspaceStore.getState()
      startTransition(() => useWorkspaceStore.getState().importFiles(files))
      // The page re-analyzes when the open file's text or name changes; an identical file changes neither.
      if (files[0]?.source === replaced.source && files[0].fileName === replaced.fileName) useWorkspaceStore.getState().analyzeNow()
      const importedKey = filesKey(useWorkspaceStore.getState())
      const text = describe(files.length) ?? (snapshot ? `Opened ${files[0]!.fileName} in place of your previous files.` : null)
      if (text) setNotice({ text, ...(snapshot ? { undo: { snapshot, importedKey } } : {}) })
    } catch (error) {
      setNotice({ text: failure(error) })
    } finally {
      setImporting(false)
    }
  }, [setNotice])

  const importYaml = useCallback(async (file: File) => {
    if (!YAML_NAME.test(file.name)) return setNotice({ text: 'Choose a .yaml or .yml file.' })
    if (file.size > MAX_FILE_BYTES) return setNotice({ text: `Import is limited to YAML files of ${formatMiB(MAX_FILE_BYTES)} or less.` })
    await run({
      confirmText: `Replace unsaved changes with ${file.name}?`,
      read: async () => [{ fileName: file.name, source: await file.text() }],
      describe: () => null,
      failure: (error) => error instanceof Error
        ? `Could not read ${file.name}: ${error.message}`
        : `Could not read ${file.name}.`,
    })
  }, [run, setNotice])

  const importFiles = useCallback(async (files: File[], origin: 'folder' | 'drop') => {
    await run({
      confirmText: `Replace unsaved changes with ${origin === 'folder' ? 'this folder' : 'these files'}?`,
      read: async () => (await import('../ingestion/archives')).readFolderFiles(files),
      describe: (count) => `Imported ${count} YAML ${count === 1 ? 'file' : 'files'}${origin === 'folder' ? ' from the folder' : ''}.`,
      failure: (error) => error instanceof Error ? error.message : 'Could not import the files.',
    })
  }, [run])

  const importZip = useCallback(async (file: File) => {
    if (!ZIP_NAME.test(file.name)) return setNotice({ text: 'Choose a .zip archive.' })
    if (file.size > MAX_ARCHIVE_BYTES) return setNotice({ text: `ZIP archive: compressed input exceeds ${formatMiB(MAX_ARCHIVE_BYTES)}.` })
    await run({
      confirmText: `Replace unsaved changes with ${file.name}?`,
      read: async () => {
        const [{ readZipArchive }, bytes] = await Promise.all([import('../ingestion/archives'), file.arrayBuffer()])
        return readZipArchive(new Uint8Array(bytes))
      },
      describe: (count) => `Imported ${count} YAML ${count === 1 ? 'file' : 'files'} from ${file.name}.`,
      failure: (error) => error instanceof Error ? error.message : `Could not import ${file.name}.`,
    })
  }, [run, setNotice])

  const importDropped = useCallback(async (files: File[], hasFolder: boolean) => {
    if (hasFolder) return setNotice({ text: 'Folders can’t be dropped here. Choose Import, then Folder, instead.' })
    if (files.length === 1 && ZIP_NAME.test(files[0]!.name)) return importZip(files[0]!)
    if (files.length === 0 || !files.every((file) => YAML_NAME.test(file.name))) {
      return setNotice({ text: 'Drop .yaml or .yml files, or a single .zip archive.' })
    }
    if (files.length === 1) return importYaml(files[0]!)
    return importFiles(files, 'drop')
  }, [importFiles, importYaml, importZip, setNotice])

  return { importing, importYaml, importFiles, importZip, importDropped }
}
