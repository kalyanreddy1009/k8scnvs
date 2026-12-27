// SPDX-License-Identifier: AGPL-3.0-only
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { PanelLeftOpen } from 'lucide-react'
import { ChangeSummaryStatus } from './components/ChangeSummaryStatus'
import { CommandCenter } from './components/CommandCenter'
import type { ProductDestination } from './components/destinations'
import { DiagnosticsPanel } from './components/DiagnosticsPanel'
import { ErrorBoundary } from './components/ErrorBoundary'
import { focusYamlEditor } from './components/focusYamlEditor'
import { DiagramPane } from './components/DiagramPane'
import { Inspector } from './components/Inspector'
import { MobileExplorerDialog } from './components/MobileExplorerDialog'
import { NavigationRail } from './components/NavigationRail'
import { ProjectExplorer } from './components/ProjectExplorer'
import { TopBar } from './components/TopBar'
import type { TopBarActions } from './components/TopBar'
import { useInspectorFocus } from './components/useInspectorFocus'
import { usePaletteShortcut } from './components/usePaletteShortcut'
import { useTheme } from './components/useTheme'
import { useWorkspaceSession } from './components/useWorkspaceSession'
import { WorkbenchBanner } from './components/WorkbenchBanner'
import { SplitHandle } from './components/WorkbenchSplit'
import { StudioGuide } from './components/StudioGuide'
import { GUIDE_RESET_EVENT } from './components/guideSteps'
import { useWorkbenchLayout } from './store/workbenchLayout'
import { useWorkspaceStore } from './store/workspace'

const SourceEditor = lazy(() => import('./components/SourceEditor').then((module) => ({ default: module.SourceEditor })))
const LearningLab = lazy(() => import('./components/LearningLab').then((module) => ({ default: module.LearningLab })))
const SimulationLab = lazy(() => import('./components/SimulationLab').then((module) => ({ default: module.SimulationLab })))
const HelmExplorer = lazy(() => import('./components/HelmExplorer').then((module) => ({ default: module.HelmExplorer })))
const ClusterExplorer = lazy(() => import('./components/ClusterExplorer').then((module) => ({ default: module.ClusterExplorer })))
const ExampleGallery = lazy(() => import('./components/ExampleGallery').then((module) => ({ default: module.ExampleGallery })))

/** One page of the app: a failure or a slow download there leaves the rest usable. */
function Page({ name, children }: { name: string; children: ReactNode }) {
  return (
    <ErrorBoundary>
      <Suspense fallback={<div className="lab-loading" role="status">Loading {name}…</div>}>{children}</Suspense>
    </ErrorBoundary>
  )
}

export default function App() {
  const { theme, toggleTheme } = useTheme()
  const projectId = useWorkspaceStore((state) => state.projectId)
  const activeVariantId = useWorkspaceStore((state) => state.activeVariantId)
  const editorPlacement = useWorkbenchLayout((state) => state.editor)
  const graphShare = useWorkbenchLayout((state) => state.graphShare)
  const [destination, setDestination] = useState<ProductDestination>('architecture')
  const [explorerCollapsed, setExplorerCollapsed] = useState(false)
  const [mobileExplorerOpen, setMobileExplorerOpen] = useState(false)
  const [problemsRequest, setProblemsRequest] = useState(0)
  const [helmVisited, setHelmVisited] = useState(false)
  const [lessonRequest, setLessonRequest] = useState<{ id: string; key: number } | null>(null)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [galleryOpen, setGalleryOpen] = useState(false)
  const [simulationSeen, setSimulationSeen] = useState(false)

  // Showing the guide again starts the whole tour, the Simulation Lab step included.
  useEffect(() => {
    const reset = () => setSimulationSeen(false)
    window.addEventListener(GUIDE_RESET_EVENT, reset)
    return () => window.removeEventListener(GUIDE_RESET_EVENT, reset)
  }, [])
  const explorerTriggerRef = useRef<HTMLButtonElement | null>(null)
  const topBarRef = useRef<TopBarActions | null>(null)
  const returnVariantId = useRef<string | null>(null)
  const lessonRequests = useRef(0)
  const hasInspector = useInspectorFocus()
  useWorkspaceSession()

  const navigate = useCallback((next: ProductDestination) => {
    // Going to the page already on screen must not remount it, or an open lesson would close.
    if (next === destination) return
    if (next === 'helm') setHelmVisited(true)
    if (next === 'simulation') setSimulationSeen(true)
    if (next === 'learning' && destination === 'architecture') returnVariantId.current = activeVariantId
    if (next === 'architecture' && destination === 'learning' && returnVariantId.current) {
      useWorkspaceStore.getState().activateVariant(returnVariantId.current)
      returnVariantId.current = null
    }
    setLessonRequest(null)
    setDestination(next)
  }, [destination, activeVariantId])

  const openLesson = useCallback((id: string) => {
    navigate('learning')
    lessonRequests.current += 1
    setLessonRequest({ id, key: lessonRequests.current })
  }, [navigate])
  const openPalette = useCallback(() => setPaletteOpen(true), [])
  const openGallery = useCallback(() => setGalleryOpen(true), [])
  const showProblems = useCallback(() => setProblemsRequest((count) => count + 1), [])
  const openSimulation = useCallback(() => navigate('simulation'), [navigate])
  // The Import menu is opened the way the Export menu is, from the top bar's own header.
  const openImportMenu = useCallback(() => {
    const menuButton = document.querySelector<HTMLElement>('.topbar .import-menu > summary')
    menuButton?.focus()
    menuButton?.click()
  }, [])
  usePaletteShortcut(openPalette)

  const inStudio = destination === 'architecture'
  const share = editorPlacement === 'beside' ? graphShare.beside : graphShare.below
  return (
    <div className="app-shell">
      {inStudio && (
        <button className="skip-link" type="button" onClick={focusYamlEditor}>
          Skip to YAML editor
        </button>
      )}
      <TopBar
        theme={theme}
        onToggleTheme={toggleTheme}
        acceptsDrops={inStudio}
        onOpenExplorer={inStudio ? () => setMobileExplorerOpen(true) : undefined}
        explorerTriggerRef={explorerTriggerRef}
        onOpenPalette={openPalette}
        onBrowseExamples={openGallery}
        actionsRef={topBarRef}
      />
      <div className="app-body">
        <NavigationRail destination={destination} onNavigate={navigate} />
        {inStudio && (
          <main className="workbench" tabIndex={-1} aria-label="k8scnvs architecture workbench">
            <ErrorBoundary>
              <WorkbenchBanner onShowProblems={showProblems} onOpenHelm={() => navigate('helm')} />
              <StudioGuide onOpenSimulation={openSimulation} onImport={openImportMenu} simulationSeen={simulationSeen} />
              <div className={`workspace${explorerCollapsed ? ' explorer-collapsed' : ''}${hasInspector ? ' inspector-open' : ''}`}>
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
                <div className={`editor-graph-column editor-${editorPlacement}`} style={{ '--graph-share': `${share}fr`, '--editor-share': `${100 - share}fr` } as CSSProperties}>
                  <DiagramPane theme={theme} onBrowseExamples={openGallery} />
                  <SplitHandle />
                  <Suspense fallback={<section className="source-editor" aria-label="YAML source editor"><div className="editor-loading">Loading YAML editor…</div></section>}>
                    <SourceEditor theme={theme} />
                  </Suspense>
                </div>
                {hasInspector && <Inspector />}
              </div>
              <MobileExplorerDialog open={mobileExplorerOpen} onClose={() => setMobileExplorerOpen(false)} triggerRef={explorerTriggerRef} />
              <DiagnosticsPanel openRequest={problemsRequest}><ChangeSummaryStatus /></DiagnosticsPanel>
            </ErrorBoundary>
          </main>
        )}
        {destination === 'learning' && (
          <Page name="Learning Lab">
            <LearningLab key={`${projectId}:${lessonRequest?.key ?? 0}`} theme={theme} initialLessonId={lessonRequest?.id} />
          </Page>
        )}
        {destination === 'simulation' && <Page name="Simulation Lab"><SimulationLab theme={theme} /></Page>}
        {destination === 'cluster' && <Page name="Cluster Explorer"><ClusterExplorer theme={theme} /></Page>}
        {helmVisited && (
          // Kept while hidden, so rendered charts and typed values survive a look at another page.
          <div className="helm-explorer-slot" hidden={destination !== 'helm'}>
            <Page name="Helm Explorer">
              <HelmExplorer key={projectId} theme={theme} onOpenArchitecture={() => navigate('architecture')} />
            </Page>
          </div>
        )}
      </div>
      <CommandCenter
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        destination={destination}
        onNavigate={navigate}
        onOpenLesson={openLesson}
        onToggleTheme={toggleTheme}
        onBrowseExamples={openGallery}
        onShowProblems={showProblems}
        topBar={topBarRef}
      />
      <Suspense fallback={null}>
        {galleryOpen && (
          <ExampleGallery onClose={() => setGalleryOpen(false)} onOpened={() => { setGalleryOpen(false); navigate('architecture') }} />
        )}
      </Suspense>
    </div>
  )
}
