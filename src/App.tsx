import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, PanelLeftOpen } from 'lucide-react'
import { DiagnosticsPanel } from './components/DiagnosticsPanel'
import { ErrorBoundary } from './components/ErrorBoundary'
import { GraphCanvas } from './components/GraphCanvas'
import { Inspector } from './components/Inspector'
import { NavigationRail } from './components/NavigationRail'
import { ProjectExplorer } from './components/ProjectExplorer'
import { SourceEditor } from './components/SourceEditor'
import { TopBar } from './components/TopBar'
import {
  selectDisplayedGraph,
  selectShowingLastValid,
  useWorkspaceStore,
} from './store/workspace'

type Theme = 'dark' | 'light'
const THEME_STORAGE_KEY = 'kubecanvas-theme'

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
  const analyzeNow = useWorkspaceStore((state) => state.analyzeNow)
  const showingLastValid = useWorkspaceStore(selectShowingLastValid)
  const diagnosticCount = useWorkspaceStore(
    (state) => state.currentAnalysis?.diagnostics.length ?? 0,
  )
  const noValidConfiguration = useWorkspaceStore(
    (state) => state.currentAnalysis !== null && !state.currentAnalysis.valid && selectDisplayedGraph(state).nodes.length === 0,
  )
  const clearSelection = useWorkspaceStore((state) => state.clearSelection)
  const inspectorWasOpen = useRef(false)
  const returnFocusRef = useRef<HTMLElement | null>(null)
  const hasInspector = useWorkspaceStore(
    (state) => state.selectedNodeId !== null || state.selectedEdgeId !== null,
  )

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme)
    } catch {
      // Storage can be unavailable in hardened browser contexts; the theme still works.
    }
  }, [theme])

  useEffect(() => {
    // shortcut: recompute this single-file graph after edits; introduce incremental patches for large projects.
    const timeout = window.setTimeout(analyzeNow, 350)
    return () => window.clearTimeout(timeout)
  }, [source, fileName, analyzeNow])

  useEffect(() => {
    if (hasInspector) {
      if (!inspectorWasOpen.current) {
        returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      }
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
  }, [hasInspector, clearSelection])

  return (
    <div className="app-shell">
      <TopBar
        theme={theme}
        onToggleTheme={() =>
          setTheme((current) => (current === 'dark' ? 'light' : 'dark'))
        }
      />
      <div className="app-body">
        <NavigationRail />
        <main className="workbench" aria-label="KubeCanvas architecture workbench">
          <ErrorBoundary>
            {showingLastValid && (
              <div className="stale-banner" role="alert">
                <AlertTriangle size={17} aria-hidden="true" />
                <div>
                  <strong>Showing last valid configuration</strong>
                  <span>
                    The current YAML has {diagnosticCount}{' '}
                    {diagnosticCount === 1 ? 'diagnostic' : 'diagnostics'}. The graph and inspector are retained while you fix it.
                  </span>
                </div>
              </div>
            )}
            {noValidConfiguration && (
              <div className="stale-banner" role="alert">
                <AlertTriangle size={17} aria-hidden="true" />
                <div>
                  <strong>No valid configuration yet</strong>
                  <span>The imported file has no valid Kubernetes documents. Fix the current YAML to build a graph.</span>
                </div>
              </div>
            )}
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
                <SourceEditor theme={theme} />
              </div>
              {hasInspector && <Inspector />}
            </div>
            <DiagnosticsPanel />
          </ErrorBoundary>
        </main>
      </div>
    </div>
  )
}
