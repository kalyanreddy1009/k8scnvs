// SPDX-License-Identifier: AGPL-3.0-only
import { loader } from '@monaco-editor/react'
import * as monaco from '../../node_modules/monaco-editor/esm/vs/editor/editor.api.js'
import '../../node_modules/monaco-editor/esm/vs/languages/definitions/yaml/register.js'
import '../../node_modules/monaco-editor/esm/vs/editor/browser/coreCommands.js'
import '../../node_modules/monaco-editor/esm/vs/editor/contrib/clipboard/browser/clipboard.js'
import '../../node_modules/monaco-editor/esm/vs/editor/contrib/find/browser/findController.js'
import '../../node_modules/monaco-editor/esm/vs/editor/contrib/folding/browser/folding.js'
import '../../node_modules/monaco-editor/esm/vs/editor/contrib/format/browser/formatActions.js'
import '../../node_modules/monaco-editor/esm/vs/editor/contrib/suggest/browser/suggestController.js'
import '../../node_modules/monaco-editor/esm/vs/editor/contrib/wordOperations/browser/wordOperations.js'
// shortcut: Vite 8 cannot resolve Monaco's package-export worker path; revisit the package import when fixed upstream.
import EditorWorker from '../../node_modules/monaco-editor/esm/vs/editor/editor.worker.js?worker'
// @ts-expect-error Monaco ships this internal runtime API without declarations.
import { errorHandler } from '../../node_modules/monaco-editor/esm/vs/base/common/errors.js'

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
