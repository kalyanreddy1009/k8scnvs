import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/geist'
import '@fontsource-variable/jetbrains-mono'
import App from './App'
import './index.css'
import { analyzeManifest } from './core'
import { useWorkspaceStore } from './store/workspace'
import { AnalysisWorkerClient } from './workers/analysisClient'

Object.assign(globalThis, {
  KubeCanvas: { analyzeManifest, useWorkspaceStore, AnalysisWorkerClient },
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
