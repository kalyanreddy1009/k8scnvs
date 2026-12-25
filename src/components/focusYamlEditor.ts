// SPDX-License-Identifier: AGPL-3.0-only
import { useWorkbenchLayout } from '../store/workbenchLayout'

// Monaco types into an EditContext element in Chromium and a textarea in other browsers.
const EDITOR_INPUT = '.monaco-host .native-edit-context, .monaco-host textarea.inputarea'

export function focusYamlEditor(): void {
  const focus = () => document.querySelector<HTMLElement>(EDITOR_INPUT)?.focus()
  // A hidden editor cannot take focus until the page has drawn it again.
  if (useWorkbenchLayout.getState().showEditor()) window.requestAnimationFrame(() => window.requestAnimationFrame(focus))
  else focus()
}
