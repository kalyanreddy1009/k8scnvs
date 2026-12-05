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

globalThis.MonacoEnvironment = {
  getWorker: () => new EditorWorker(),
}
loader.config({ monaco })
