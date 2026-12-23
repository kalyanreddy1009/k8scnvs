// SPDX-License-Identifier: AGPL-3.0-only

// Monaco types into an EditContext element in Chromium and a textarea in other browsers.
const EDITOR_INPUT = '.monaco-host .native-edit-context, .monaco-host textarea.inputarea'

export function focusYamlEditor(): void {
  document.querySelector<HTMLElement>(EDITOR_INPUT)?.focus()
}
