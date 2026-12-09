// SPDX-License-Identifier: AGPL-3.0-only
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/geist'
import '@fontsource-variable/jetbrains-mono'
import App from './App'
import './index.css'
import { analyzeManifest } from './core'
import { useWorkspaceStore } from './store/workspace'
import { AnalysisWorkerClient } from './workers/analysisClient'
import { migrateLegacyStorage } from './persistence/legacyMigration'

Object.assign(globalThis, {
  k8scnvs: { analyzeManifest, useWorkspaceStore, AnalysisWorkerClient },
})

async function start(): Promise<void> {
  // Run the one-time legacy migration before the first render, because the theme is read during render.
  await migrateLegacyStorage()
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}

void start()
