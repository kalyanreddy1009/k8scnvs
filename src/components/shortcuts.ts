// SPDX-License-Identifier: AGPL-3.0-only

const isMac = /Mac/.test(navigator.platform)
export const PALETTE_SHORTCUT = isMac ? '⌘K' : 'Ctrl+K'
export const TAB_KEY_SHORTCUT = isMac ? 'Ctrl+Shift+M' : 'Ctrl+M'

export const shortcuts: ReadonlyArray<{ keys: string; action: string }> = [
  { keys: PALETTE_SHORTCUT, action: 'Search resources, pages and actions' },
  { keys: 'Enter', action: 'Open the focused resource or relationship' },
  { keys: 'Arrow keys', action: 'Move the selected resource' },
  { keys: 'Shift+drag', action: 'Select several resources' },
  { keys: 'Escape', action: 'Close the details panel or menu' },
  { keys: TAB_KEY_SHORTCUT, action: 'Let Tab leave the YAML editor' },
]
