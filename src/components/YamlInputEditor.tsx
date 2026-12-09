// SPDX-License-Identifier: AGPL-3.0-only
import Editor from '@monaco-editor/react'
import type * as monaco from 'monaco-editor'
import './monacoSetup'
import { defineThemes } from './monacoThemes'

const options: monaco.editor.IStandaloneEditorConstructionOptions = {
  automaticLayout: true,
  folding: true,
  fontFamily: '"JetBrains Mono Variable", "JetBrains Mono", monospace',
  fontSize: 12,
  lineHeight: 20,
  minimap: { enabled: false },
  padding: { top: 12, bottom: 12 },
  scrollBeyondLastLine: false,
  smoothScrolling: false,
  tabSize: 2,
  insertSpaces: true,
  fixedOverflowWidgets: true,
}

export function YamlInputEditor({ modelKey, fileName, source, theme, onChange }: {
  modelKey: string
  fileName: string
  source: string
  theme: 'dark' | 'light'
  onChange: (source: string) => void
}) {
  return (
    <section className="render-source-editor" aria-label="Render input editor">
      <Editor
        path={`inmemory://k8scnvs-render/${modelKey}/${fileName}`}
        language="yaml"
        value={source}
        theme={`k8scnvs-${theme}`}
        beforeMount={defineThemes}
        options={{ ...options, ariaLabel: 'Values and render input YAML editor' }}
        onChange={(value) => onChange(value ?? '')}
        loading={<div className="editor-loading" role="status">Loading values editor…</div>}
      />
    </section>
  )
}
