// SPDX-License-Identifier: AGPL-3.0-only
import type { Monaco } from '@monaco-editor/react'

export function defineThemes(instance: Monaco) {
  instance.editor.defineTheme('k8scnvs-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'key', foreground: 'A9BCF5' },
      { token: 'type', foreground: 'A9BCF5' },
      { token: 'string', foreground: 'C3D4B0' },
      { token: 'number', foreground: 'D7B85C' },
      { token: 'comment', foreground: '8792A3' },
      { token: 'keyword', foreground: 'B697E6' },
    ],
    colors: {
      'editor.background': '#0D0F12',
      'editor.foreground': '#D9DDE3',
      'editor.lineHighlightBackground': '#14171C',
      'editorLineNumber.foreground': '#8792A3',
      'editorLineNumber.activeForeground': '#9AA2AF',
      'editorCursor.foreground': '#A9BCF5',
      'editor.selectionBackground': '#34405E',
      'editor.inactiveSelectionBackground': '#252D40',
      'editorIndentGuide.background1': '#20242B',
      'editorIndentGuide.activeBackground1': '#3B4350',
      'editorWidget.background': '#14171C',
      'editorWidget.border': '#30353E',
    },
  })
  instance.editor.defineTheme('k8scnvs-light', {
    base: 'vs',
    inherit: true,
    rules: [
      { token: 'key', foreground: '425EAA' },
      { token: 'type', foreground: '425EAA' },
      { token: 'string', foreground: '4E6B35' },
      { token: 'number', foreground: '866313' },
      { token: 'comment', foreground: '5F6875' },
      { token: 'keyword', foreground: '76509D' },
    ],
    colors: {
      'editor.background': '#FAFAF8',
      'editor.foreground': '#24272C',
      'editor.lineHighlightBackground': '#F0F0ED',
      'editorLineNumber.foreground': '#5F6875',
      'editorLineNumber.activeForeground': '#555D68',
      'editorCursor.foreground': '#425EAA',
      'editor.selectionBackground': '#D7DFF2',
      'editor.inactiveSelectionBackground': '#E7EBF3',
      'editorIndentGuide.background1': '#E2E2DE',
      'editorIndentGuide.activeBackground1': '#C4C8CE',
      'editorWidget.background': '#FAFAF8',
      'editorWidget.border': '#D5D6D2',
    },
  })
}
