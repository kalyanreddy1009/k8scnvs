// SPDX-License-Identifier: AGPL-3.0-only
import type { Monaco } from '@monaco-editor/react'

export function defineThemes(instance: Monaco) {
  instance.editor.defineTheme('k8scnvs-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'key', foreground: '9FC3D6' },
      { token: 'type', foreground: '9FC3D6' },
      { token: 'string', foreground: 'C3D4B0' },
      { token: 'number', foreground: 'D7B85C' },
      { token: 'comment', foreground: '8A9599' },
      { token: 'keyword', foreground: 'B697E6' },
    ],
    colors: {
      'editor.background': '#0B0E10',
      'editor.foreground': '#D6DBDB',
      'editor.lineHighlightBackground': '#14191C',
      'editorLineNumber.foreground': '#8A9599',
      'editorLineNumber.activeForeground': '#D6DBDB',
      'editorCursor.foreground': '#8FE6F2',
      'editor.selectionBackground': '#24474F',
      'editor.inactiveSelectionBackground': '#1A2E34',
      'editorIndentGuide.background1': '#1F2629',
      'editorIndentGuide.activeBackground1': '#3F4A4F',
      'editorWidget.background': '#14191C',
      'editorWidget.border': '#2F373B',
    },
  })
  instance.editor.defineTheme('k8scnvs-light', {
    base: 'vs',
    inherit: true,
    rules: [
      { token: 'key', foreground: '2B6078' },
      { token: 'type', foreground: '2B6078' },
      { token: 'string', foreground: '4E6B35' },
      { token: 'number', foreground: '866313' },
      { token: 'comment', foreground: '5F6875' },
      { token: 'keyword', foreground: '76509D' },
    ],
    colors: {
      'editor.background': '#F9FBFB',
      'editor.foreground': '#1F272B',
      'editor.lineHighlightBackground': '#EEF3F3',
      'editorLineNumber.foreground': '#5F6875',
      'editorLineNumber.activeForeground': '#555D68',
      'editorCursor.foreground': '#0B7184',
      'editor.selectionBackground': '#C9E5EA',
      'editor.inactiveSelectionBackground': '#DFEEF1',
      'editorIndentGuide.background1': '#DEE5E5',
      'editorIndentGuide.activeBackground1': '#C4C8CE',
      'editorWidget.background': '#F9FBFB',
      'editorWidget.border': '#D0D8D8',
    },
  })
}
