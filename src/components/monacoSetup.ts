// SPDX-License-Identifier: AGPL-3.0-only
import { loader } from '@monaco-editor/react'
import * as monaco from 'monaco-editor/editor/editor.api.js'
import 'monaco-editor/languages/definitions/yaml/register.js'
import 'monaco-editor/editor/browser/coreCommands.js'
import 'monaco-editor/editor/contrib/clipboard/browser/clipboard.js'
import 'monaco-editor/editor/contrib/find/browser/findController.js'
import 'monaco-editor/editor/contrib/folding/browser/folding.js'
import 'monaco-editor/editor/contrib/format/browser/formatActions.js'
import 'monaco-editor/editor/contrib/suggest/browser/suggestController.js'
import 'monaco-editor/editor/contrib/toggleTabFocusMode/browser/toggleTabFocusMode.js'
import 'monaco-editor/editor/contrib/wordOperations/browser/wordOperations.js'
// shortcut: Vite 8 cannot resolve Monaco's package-export worker path; revisit the package import when fixed upstream.
import EditorWorker from '../../node_modules/monaco-editor/esm/vs/editor/editor.worker.js?worker'
// @ts-expect-error Monaco ships this internal runtime API without declarations.
import { errorHandler } from 'monaco-editor/base/common/errors.js'

const defaultMonacoErrorHandler = errorHandler.unexpectedErrorHandler
errorHandler.unexpectedErrorHandler = (error: unknown) => {
  // Monaco rethrows raw worker Event objects; consume only those and retain its fallback.
  if (!(error instanceof Event)) {
    defaultMonacoErrorHandler(error)
    return
  }
  error.preventDefault()
}

globalThis.MonacoEnvironment = {
  getWorker: () => new EditorWorker(),
}
loader.config({ monaco })
