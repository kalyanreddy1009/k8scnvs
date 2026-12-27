// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useState } from 'react'
import type { KeyboardEvent } from 'react'
import Editor from '@monaco-editor/react'
import type { Monaco } from '@monaco-editor/react'
import * as monaco from 'monaco-editor/editor/editor.api.js'
import './monacoSetup'
import { Code2, Plus } from 'lucide-react'
import type { Diagnostic } from '../core'
import { useWorkspaceStore } from '../store/workspace'
import { FileActions } from './FileActions'
import { FileName } from './FileName'
import { canTypeKey } from './keyPosition'
import { defineThemes } from './monacoThemes'
import { TAB_KEY_SHORTCUT } from './shortcuts'

const EMPTY_DIAGNOSTICS: Diagnostic[] = []

const editorOptions: monaco.editor.IStandaloneEditorConstructionOptions = {
  ariaLabel: `Kubernetes YAML manifest editor. Press ${TAB_KEY_SHORTCUT} to let Tab leave the editor.`,
  automaticLayout: true,
  folding: true,
  foldingHighlight: true,
  fontFamily: '"JetBrains Mono Variable", "JetBrains Mono", monospace',
  fontSize: 12,
  lineHeight: 20,
  lineNumbers: 'on',
  minimap: { enabled: false },
  padding: { top: 12, bottom: 12 },
  renderLineHighlight: 'line',
  scrollBeyondLastLine: false,
  smoothScrolling: false,
  tabSize: 2,
  insertSpaces: true,
  wordWrap: 'off',
  fixedOverflowWidgets: true,
  // Monaco sees plain YAML words as strings. Only schema keys are offered, never other words from the file.
  quickSuggestions: { other: true, comments: false, strings: true },
  wordBasedSuggestions: 'off',
  scrollbar: {
    verticalScrollbarSize: 10,
    horizontalScrollbarSize: 10,
  },
}

let languageProvidersRegistered = false
function registerLanguageFeatures(instance: Monaco) {
  if (languageProvidersRegistered) return
  languageProvidersRegistered = true
  instance.languages.registerCompletionItemProvider('yaml', {
    triggerCharacters: [' '],
    provideCompletionItems: async (
      model: monaco.editor.ITextModel,
      position: monaco.Position,
      context: monaco.languages.CompletionContext,
    ) => {
      const typed = model.getLineContent(position.lineNumber).slice(0, position.column - 1)
      const spaceOnBlankLine = context.triggerKind === instance.languages.CompletionTriggerKind.TriggerCharacter && typed.trim() === ''
      const linesAbove = model.getLinesContent().slice(0, position.lineNumber - 1)
      if (spaceOnBlankLine || !canTypeKey(linesAbove, typed)) return { suggestions: [] }
      try {
        const { schemaCompletions } = await import('../schema/schema')
        const completions = await schemaCompletions(model.getValue(), model.getOffsetAt(position))
        const word = model.getWordUntilPosition(position)
        const range = {
          startLineNumber: position.lineNumber,
          startColumn: word.startColumn,
          endLineNumber: position.lineNumber,
          endColumn: word.endColumn,
        }
        return {
          suggestions: completions.map((completion) => ({
            label: completion.label,
            kind: instance.languages.CompletionItemKind.Property,
            insertText: completion.insertText,
            detail: completion.detail,
            range,
          })),
        }
      } catch (error) {
        console.warn('Schema completion failed', error)
        return { suggestions: [] }
      }
    },
  })
  instance.languages.registerDocumentFormattingEditProvider('yaml', {
    provideDocumentFormattingEdits: async (model: monaco.editor.ITextModel) => {
      try {
        const { formatManifest } = await import('../schema/schema')
        return [{ range: model.getFullModelRange(), text: formatManifest(model.getValue()) }]
      } catch {
        return []
      }
    },
  })
}

export function SourceEditor({ theme }: { theme: 'dark' | 'light' }) {
  const [editorInstance, setEditorInstance] =
    useState<monaco.editor.IStandaloneCodeEditor | null>(null)
  const source = useWorkspaceStore((state) => state.source)
  const fileName = useWorkspaceStore((state) => state.fileName)
  const files = useWorkspaceStore((state) => state.files)
  const activeFileId = useWorkspaceStore((state) => state.activeFileId)
  const secretPersistenceOptIn = useWorkspaceStore((state) => state.secretPersistenceOptIn)
  const persistenceStatus = useWorkspaceStore((state) => state.persistenceStatus)
  const activateFile = useWorkspaceStore((state) => state.activateFile)
  const addFile = useWorkspaceStore((state) => state.addFile)
  const diagnostics = useWorkspaceStore(
    (state) => state.currentAnalysis?.diagnostics ?? EMPTY_DIAGNOSTICS,
  )
  const schemaDiagnostics = useWorkspaceStore((state) => state.schemaDiagnostics)
  const revealRequest = useWorkspaceStore((state) => state.revealRequest)
  const setSource = useWorkspaceStore((state) => state.setSource)

  function newFile() {
    let suffix = 1
    while (files.some((file) => file.name === `manifests/untitled-${suffix}.yaml`)) suffix += 1
    addFile(`manifests/untitled-${suffix}.yaml`)
  }

  function tabKeyDown(event: KeyboardEvent<HTMLButtonElement>, fileId: string) {
    const index = files.findIndex((file) => file.id === fileId)
    let nextIndex: number | undefined
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % files.length
    if (event.key === 'ArrowLeft') nextIndex = (index - 1 + files.length) % files.length
    if (event.key === 'Home') nextIndex = 0
    if (event.key === 'End') nextIndex = files.length - 1
    if (nextIndex === undefined) return
    event.preventDefault()
    const nextId = files[nextIndex]!.id
    activateFile(nextId)
    document.getElementById(`file-tab-${nextId}`)?.focus()
  }

  useEffect(() => {
    document.getElementById(`file-tab-${activeFileId}`)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [activeFileId])

  const beforeMount = useCallback((instance: Monaco) => {
    defineThemes(instance)
    registerLanguageFeatures(instance)
  }, [])

  const onMount = useCallback(
    (instance: monaco.editor.IStandaloneCodeEditor) => {
      setEditorInstance(instance)
    },
    [],
  )

  useEffect(() => {
    const model = editorInstance?.getModel()
    if (!model) return
    const lineCount = model.getLineCount()
    const markers: monaco.editor.IMarkerData[] = [...diagnostics, ...schemaDiagnostics]
      .filter((diagnostic) => !diagnostic.file || diagnostic.file === fileName)
      .map((diagnostic) => {
        const startLineNumber = Math.min(
          lineCount,
          Math.max(1, diagnostic.line ?? 1),
        )
        const startColumn = Math.max(1, diagnostic.column ?? 1)
        const maxColumn = model.getLineMaxColumn(startLineNumber)
        return {
          severity:
            diagnostic.severity === 'error'
              ? monaco.MarkerSeverity.Error
              : diagnostic.severity === 'warning'
                ? monaco.MarkerSeverity.Warning
                : monaco.MarkerSeverity.Info,
          message: diagnostic.message,
          startLineNumber,
          startColumn: Math.min(startColumn, maxColumn),
          endLineNumber: startLineNumber,
          endColumn: Math.min(Math.max(startColumn + 1, 2), maxColumn),
          source: 'k8scnvs structural analysis',
        }
      },
    )
    monaco.editor.setModelMarkers(model, 'k8scnvs', markers)
    return () => {
      if (!model.isDisposed()) {
        monaco.editor.setModelMarkers(model, 'k8scnvs', [])
      }
    }
  }, [diagnostics, schemaDiagnostics, editorInstance, fileName])

  useEffect(() => {
    if (!editorInstance || revealRequest.sequence === 0) return
    const model = editorInstance.getModel()
    if (!model) return
    const lineNumber = Math.min(
      model.getLineCount(),
      Math.max(1, revealRequest.line),
    )
    const column = Math.min(
      model.getLineMaxColumn(lineNumber),
      Math.max(1, revealRequest.column),
    )
    editorInstance.revealLineInCenter(lineNumber)
    editorInstance.setPosition({ lineNumber, column })
  }, [editorInstance, revealRequest])

  return (
    <section className="source-editor" aria-label="YAML source editor">
      <div className="editor-tabbar">
        <div className="file-tabs" role="tablist" aria-label="YAML files">
          {files.map((file) => {
            const selected = file.id === activeFileId
            const notSaved = (file.containsSecret && !secretPersistenceOptIn) || ['error', 'conflict', 'unavailable'].includes(persistenceStatus)
            return (
              <button
                className={`editor-tab${selected ? ' active' : ''}`}
                id={`file-tab-${file.id}`}
                key={file.id}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls="yaml-editor-panel"
                tabIndex={selected ? 0 : -1}
                onClick={() => activateFile(file.id)}
                onKeyDown={(event) => tabKeyDown(event, file.id)}
              >
                <Code2 size={14} aria-hidden="true" />
                <FileName name={file.name} />
                {file.source !== file.savedSource && (
                  <>
                    <span className="unsaved-dot" aria-hidden="true" />
                    <span className="visually-hidden">Unsaved changes</span>
                  </>
                )}
                {notSaved && <span className="not-saved-label">Not saved</span>}
              </button>
            )
          })}
        </div>
        <button className="icon-button compact" type="button" onClick={newFile} aria-label="New YAML file" title="New YAML file">
          <Plus size={15} aria-hidden="true" />
        </button>
        <FileActions key={activeFileId} />
        <span className="editor-mode">Checked as you type</span>
        <span className="editor-tab-hint" aria-hidden="true"><kbd>{TAB_KEY_SHORTCUT}</kbd> lets Tab leave the editor</span>
      </div>
      <div
        className="monaco-host"
        id="yaml-editor-panel"
        role="tabpanel"
        aria-labelledby={`file-tab-${activeFileId}`}
      >
        <Editor
          // Without the file name: a renamed file must keep its editor contents and undo history.
          path={`inmemory://k8scnvs-workspace/${activeFileId}.yaml`}
          language="yaml"
          value={source}
          theme={theme === 'dark' ? 'k8scnvs-dark' : 'k8scnvs-light'}
          options={editorOptions}
          beforeMount={beforeMount}
          onMount={onMount}
          onChange={(value) => setSource(value ?? '')}
          loading={<div className="editor-loading">Loading local editor…</div>}
        />
      </div>
    </section>
  )
}
