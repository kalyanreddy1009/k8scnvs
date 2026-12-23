// SPDX-License-Identifier: AGPL-3.0-only
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { PanelLeftOpen } from 'lucide-react'
import { focusYamlEditor } from './components/focusYamlEditor'
import { DiagnosticsPanel } from './components/DiagnosticsPanel'
import { ChangeSummaryNotice } from './components/ChangeSummaryNotice'
import { ErrorBoundary } from './components/ErrorBoundary'
import { GraphCanvas } from './components/GraphCanvas'
import { Inspector } from './components/Inspector'
import { NavigationRail } from './components/NavigationRail'
import type { ProductDestination } from './components/NavigationRail'
import { ProjectExplorer } from './components/ProjectExplorer'
import { TopBar } from './components/TopBar'
import { WorkbenchBanner } from './components/WorkbenchBanner'
import {
  selectNotSavedSecretFiles,
  useWorkspaceStore,
} from './store/workspace'

const SourceEditor = lazy(() => import('./components/SourceEditor').then((module) => ({ default: module.SourceEditor })))
const LearningLab = lazy(() => import('./components/LearningLab').then((module) => ({ default: module.LearningLab })))
const SimulationLab = lazy(() => import('./components/SimulationLab').then((module) => ({ default: module.SimulationLab })))
const HelmExplorer = lazy(() => import('./components/HelmExplorer').then((module) => ({ default: module.HelmExplorer })))
const ClusterExplorer = lazy(() => import('./components/ClusterExplorer').then((module) => ({ default: module.ClusterExplorer })))

type Theme = 'dark' | 'light'
const THEME_STORAGE_KEY = 'k8scnvs-theme'

function initialTheme(): Theme {
  try {
    return window.localStorage.getItem(THEME_STORAGE_KEY) === 'light' ? 'light' : 'dark'
  } catch {
    return 'dark'
  }
}

export default function App() {
  const [theme, setTheme] = useState<Theme>(initialTheme)
  const [explorerCollapsed, setExplorerCollapsed] = useState(false)
  const source = useWorkspaceStore((state) => state.source)
  const fileName = useWorkspaceStore((state) => state.fileName)
  const activeVariantId = useWorkspaceStore((state) => state.activeVariantId)
  const projectId = useWorkspaceStore((state) => state.projectId)
  const analyzeNow = useWorkspaceStore((state) => state.analyzeNow)
  const clearSelection = useWorkspaceStore((state) => state.clearSelection)
  const dirty = useWorkspaceStore((state) => state.dirty)
  const secretNotSaved = useWorkspaceStore((state) => selectNotSavedSecretFiles(state).length > 0)
  const persistenceStatus = useWorkspaceStore((state) => state.persistenceStatus)
  const workspaceRevision = useWorkspaceStore((state) => state.workspaceRevision)
  const initializePersistence = useWorkspaceStore((state) => state.initializePersistence)
  const persistenceInitialized = useRef(false)
  const inspectorWasOpen = useRef(false)
  const returnFocusRef = useRef<HTMLElement | null>(null)
  const [mobileExplorerOpen, setMobileExplorerOpen] = useState(false)
  const explorerDialogRef = useRef<HTMLDialogElement | null>(null)
  const explorerTriggerRef = useRef<HTMLButtonElement | null>(null)
  const mobileExplorerWasOpen = useRef(false)
  const hasInspector = useWorkspaceStore(
    (state) => state.selectedNodeId !== null || state.selectedEdgeId !== null,
  )
  const selectedNodeId = useWorkspaceStore((state) => state.selectedNodeId)
  const selectedEdgeId = useWorkspaceStore((state) => state.selectedEdgeId)
  const selectionKey = `${selectedNodeId ?? ''}|${selectedEdgeId ?? ''}`
  const [destination, setDestination] = useState<ProductDestination>('architecture')
  const [problemsRequest, setProblemsRequest] = useState(0)
  const [helmVisited, setHelmVisited] = useState(false)
  const returnVariantId = useRef<string | null>(null)

  function navigate(next: ProductDestination) {
    if (next === 'helm') setHelmVisited(true)
    if (next === 'learning' && destination === 'architecture') returnVariantId.current = activeVariantId
    if (next === 'architecture' && destination === 'learning' && returnVariantId.current) {
      useWorkspaceStore.getState().activateVariant(returnVariantId.current)
      returnVariantId.current = null
    }
    setDestination(next)
  }

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme)
    } catch {
      // Storage can be unavailable in hardened browser contexts; the theme still works.
    }
  }, [theme])

  useEffect(() => {
    if (persistenceInitialized.current) return
    persistenceInitialized.current = true
    void initializePersistence()
  }, [initializePersistence])

  useEffect(() => {
    if (workspaceRevision === 0) return
    const timeout = window.setTimeout(() => {
      const state = useWorkspaceStore.getState()
      if (['disabled', 'loading', 'error', 'conflict', 'unavailable'].includes(state.persistenceStatus)) return
      void state.persistNow()
    }, 450)
    return () => window.clearTimeout(timeout)
  }, [workspaceRevision])

  useEffect(() => {
    // shortcut: recompute the active variant graph after edits; workers arrive in task 7.
    const timeout = window.setTimeout(analyzeNow, 350)
    return () => window.clearTimeout(timeout)
  }, [source, fileName, activeVariantId, projectId, analyzeNow])

  useEffect(() => {
    const persistenceWarning = secretNotSaved || ['error', 'conflict', 'unavailable'].includes(persistenceStatus)
    if (!dirty && !persistenceWarning) return
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warnBeforeUnload)
    return () => window.removeEventListener('beforeunload', warnBeforeUnload)
  }, [dirty, secretNotSaved, persistenceStatus])

  useEffect(() => {
    if (hasInspector) {
      returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      inspectorWasOpen.current = true
      const handleEscape = (event: KeyboardEvent) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        clearSelection()
      }
      document.addEventListener('keydown', handleEscape)
      return () => document.removeEventListener('keydown', handleEscape)
    }

    inspectorWasOpen.current = false
    const target = returnFocusRef.current
    returnFocusRef.current = null
    if (!target) return
    const frame = window.requestAnimationFrame(() => target.focus())
    return () => window.cancelAnimationFrame(frame)
  }, [hasInspector, clearSelection, selectionKey])

  useEffect(() => {
    // Narrow layouts stack the inspector under the editor, where a new selection would go unseen.
    if (!hasInspector || !window.matchMedia?.('(max-width: 900px)').matches) return
    document.querySelector('.workspace > .inspector')?.scrollIntoView?.({ block: 'nearest' })
  }, [hasInspector, selectionKey])

  useEffect(() => {
    const dialog = explorerDialogRef.current
    if (!dialog) return
    if (mobileExplorerOpen) {
      if (!dialog.open) {
        if (typeof dialog.showModal === 'function') dialog.showModal()
        else dialog.setAttribute('open', '')
        dialog.querySelector('input')?.focus()
      }
      mobileExplorerWasOpen.current = true
      return
    }
    if (mobileExplorerWasOpen.current) {
      mobileExplorerWasOpen.current = false
      if (dialog.open) {
        if (typeof dialog.close === 'function') dialog.close()
        else dialog.removeAttribute('open')
      }
      explorerTriggerRef.current?.focus()
    }
  }, [mobileExplorerOpen])

  useEffect(() => {
    const dialog = explorerDialogRef.current
    if (!dialog) return
    const handleCancel = (event: Event) => {
      event.preventDefault()
      setMobileExplorerOpen(false)
    }
    dialog.addEventListener('cancel', handleCancel)
    return () => dialog.removeEventListener('cancel', handleCancel)
  }, [])

  useEffect(() => {
    if (!mobileExplorerOpen) return
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setMobileExplorerOpen(false)
    }
    document.addEventListener('keydown', handleEscape)
    return () => document.removeEventListener('keydown', handleEscape)
  }, [mobileExplorerOpen])

  return (
    <div className="app-shell">
      {destination === 'architecture' && (
        <button className="skip-link" type="button" onClick={focusYamlEditor}>
          Skip to YAML editor
        </button>
      )}
      <TopBar
        theme={theme}
        onToggleTheme={() =>
          setTheme((current) => (current === 'dark' ? 'light' : 'dark'))
        }
        acceptsDrops={destination === 'architecture'}
        onOpenExplorer={() => setMobileExplorerOpen(true)}
        explorerTriggerRef={explorerTriggerRef}
      />
      <div className="app-body">
        <NavigationRail destination={destination} onNavigate={navigate} />
        {destination === 'architecture' ? (
        <main className="workbench" aria-label="k8scnvs architecture workbench">
          <ErrorBoundary>
            <WorkbenchBanner
              onShowProblems={() => setProblemsRequest((count) => count + 1)}
              onOpenHelm={() => navigate('helm')}
            />
            <ChangeSummaryNotice listRemoved={false} />
            <div
              className={`workspace${explorerCollapsed ? ' explorer-collapsed' : ''}${hasInspector ? ' inspector-open' : ''}`}
            >
              {explorerCollapsed ? (
                <div className="collapsed-explorer">
                  <button
                    className="icon-button"
                    type="button"
                    onClick={() => setExplorerCollapsed(false)}
                    aria-label="Open project explorer"
                    title="Open project explorer"
                  >
                    <PanelLeftOpen size={17} aria-hidden="true" />
                  </button>
                </div>
              ) : (
                <ProjectExplorer onCollapse={() => setExplorerCollapsed(true)} />
              )}
              <div className="editor-graph-column">
                <GraphCanvas theme={theme} />
                <Suspense fallback={<section className="source-editor" aria-label="YAML source editor"><div className="editor-loading">Loading YAML editor…</div></section>}>
                  <SourceEditor theme={theme} />
                </Suspense>
              </div>
              {hasInspector && <Inspector />}
            </div>
            <dialog
              ref={explorerDialogRef}
              className="mobile-explorer-dialog"
              aria-label="Project and resource explorer"
            >
              {mobileExplorerOpen && (
                <ProjectExplorer onCollapse={() => setMobileExplorerOpen(false)} onChoose={() => setMobileExplorerOpen(false)} />
              )}
            </dialog>
            <DiagnosticsPanel openRequest={problemsRequest} />
          </ErrorBoundary>
        </main>
        ) : destination === 'helm' ? null : destination === 'cluster' ? (
          <ErrorBoundary>
            <Suspense fallback={<div className="lab-loading" role="status">Loading Cluster Explorer…</div>}>
              <ClusterExplorer theme={theme} />
            </Suspense>
          </ErrorBoundary>
        ) : (
          <ErrorBoundary>
            <Suspense fallback={<div className="lab-loading" role="status">Loading {destination === 'learning' ? 'Learning' : 'Simulation'} Lab…</div>}>
              {destination === 'learning' ? <LearningLab key={projectId} theme={theme} /> : <SimulationLab theme={theme} />}
            </Suspense>
          </ErrorBoundary>
        )}
        {helmVisited && (
          <div className="helm-explorer-slot" hidden={destination !== 'helm'}>
            <ErrorBoundary>
              <Suspense fallback={<div className="lab-loading" role="status">Loading Helm Explorer…</div>}>
                <HelmExplorer key={projectId} theme={theme} onOpenArchitecture={() => navigate('architecture')} />
              </Suspense>
            </ErrorBoundary>
          </div>
        )}
      </div>
    </div>
  )
}
