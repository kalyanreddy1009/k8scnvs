import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Plug, RefreshCw, Unplug, Upload } from 'lucide-react'
import { checkClusterHealth, disconnectCluster, listClusterContexts, snapshotCluster, watchCluster } from '../cluster/client'
import type { ClusterContext, ClusterSnapshot } from '../cluster/types'
import { applyClusterWatchEvent, createClusterWatchState } from '../cluster/watchState'
import type { ClusterWatchState } from '../cluster/watchState'
import { buildObservedGraph } from '../observed/observedGraph'
import { buildDriftComparison, DRIFT_STALE_AFTER_MS } from '../observed/drift'
import { AIAssistantPanel } from '../ai/AIAssistantPanel'
import { TelemetryPanel } from '../telemetry/TelemetryPanel'
import { projectTelemetryTraffic } from '../telemetry/traffic'
import type { TelemetryQueryResult } from '../telemetry/types'
import { useWorkspaceStore } from '../store/workspace'
import { ObservedGraphCanvas } from './ObservedGraphCanvas'
import '../styles/cluster.css'

type HelperState = 'checking' | 'ready' | 'unavailable'
type WatchStatus = 'starting' | 'running' | 'reconnecting' | 'stopping' | 'stopped' | 'error'
type OperationKind = 'file' | 'snapshot' | 'disconnect' | 'watch' | null

const NO_DRIFT_ENTRIES = [] as const

function phase(resource: ClusterSnapshot['resources'][number]): string {
  const status = resource.raw.status
  return status && typeof status === 'object' && 'phase' in status ? String(status.phase) : 'Not reported'
}

async function waitForWatchSettlement(promise: Promise<void> | null): Promise<void> {
  if (!promise) return
  try {
    await promise
  } catch {
    // The watch owner reports active stream failures; cancellation is expected here.
  }
}

export function ClusterExplorer({ theme }: { theme: 'dark' | 'light' }) {
  const [helperState, setHelperState] = useState<HelperState>('checking')
  const [kubeconfig, setKubeconfig] = useState('')
  const [contexts, setContexts] = useState<ClusterContext[]>([])
  const [selectedContext, setSelectedContext] = useState('')
  const [namespace, setNamespace] = useState('')
  const [snapshot, setSnapshot] = useState<ClusterSnapshot | null>(null)
  const [telemetryResult, setTelemetryResult] = useState<TelemetryQueryResult | null>(null)
  const [aiResetKey, setAIResetKey] = useState(0)
  const [watchStatus, setWatchStatus] = useState<WatchStatus>('stopped')
  const [watchMessage, setWatchMessage] = useState('Watch stopped. Start watch to update this observed snapshot.')
  const [comparisonNow, setComparisonNow] = useState(() => Date.now())
  const desiredAnalysis = useWorkspaceStore((state) => state.currentAnalysis)
  const [busyOperation, setBusyOperation] = useState<OperationKind>(null)
  const busy = busyOperation !== null
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const mountedRef = useRef(true)
  const operationGenerationRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)
  const watchAbortRef = useRef<AbortController | null>(null)
  const watchPromiseRef = useRef<Promise<void> | null>(null)
  const watchGenerationRef = useRef(0)
  const watchStateRef = useRef<ClusterWatchState | null>(null)
  const fileRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    let current = true
    void checkClusterHealth().then(() => {
      if (current) setHelperState('ready')
    }).catch(() => {
      if (current) setHelperState('unavailable')
    })
    return () => { current = false }
  }, [])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      operationGenerationRef.current += 1
      abortRef.current?.abort()
      watchGenerationRef.current += 1
      watchAbortRef.current?.abort()
      watchStateRef.current = null
    }
  }, [])

  useEffect(() => {
    if (!snapshot) return
    const interval = window.setInterval(() => setComparisonNow(Date.now()), 30_000)
    return () => window.clearInterval(interval)
  }, [snapshot])

  const context = contexts.find((candidate) => candidate.name === selectedContext)
  const watchActive = watchStatus === 'starting' || watchStatus === 'running' || watchStatus === 'reconnecting' || watchStatus === 'stopping'
  const graph = useMemo(() => snapshot ? buildObservedGraph(snapshot.resources) : null, [snapshot])
  const telemetryTraffic = useMemo(() => projectTelemetryTraffic(telemetryResult, graph), [telemetryResult, graph])
  const sortedResources = useMemo(() => snapshot?.resources.slice().sort((left, right) =>
    `${left.kind}/${left.namespace}/${left.name}`.localeCompare(`${right.kind}/${right.namespace}/${right.name}`),
  ) ?? [], [snapshot])
  const drift = useMemo(() => snapshot && desiredAnalysis ? buildDriftComparison(
    desiredAnalysis,
    snapshot.resources,
    { now: new Date(comparisonNow).toISOString() },
  ) : null, [snapshot, desiredAnalysis, comparisonNow])
  const snapshotObservedMs = snapshot ? Date.parse(snapshot.provenance.observedAt) : Number.NaN
  const snapshotStale = Number.isFinite(snapshotObservedMs) && comparisonNow - snapshotObservedMs > DRIFT_STALE_AFTER_MS

  function operationIsCurrent(operationId: number): boolean {
    return mountedRef.current && operationGenerationRef.current === operationId
  }

  function resetAI() {
    setAIResetKey((current) => current + 1)
  }

  function cancelWatch(): number {
    watchGenerationRef.current += 1
    watchAbortRef.current?.abort()
    watchAbortRef.current = null
    watchStateRef.current = null
    return watchGenerationRef.current
  }

  async function stopWatch() {
    const previousWatch = watchPromiseRef.current
    if (!watchActive && !previousWatch) return
    const operationId = operationGenerationRef.current
    const watchGeneration = cancelWatch()
    if (previousWatch) {
      setWatchStatus('stopping')
      setWatchMessage('Watch stopping. Waiting for helper cleanup…')
      await waitForWatchSettlement(previousWatch)
      if (!operationIsCurrent(operationId) || watchGenerationRef.current !== watchGeneration) return
    }
    if (!mountedRef.current || watchGenerationRef.current !== watchGeneration) return
    setWatchStatus('stopped')
    setWatchMessage('Watch stopped. Last observed state is retained.')
  }

  async function startWatch() {
    if (!snapshot || !kubeconfig || !selectedContext || busy || watchActive) return
    const operationId = ++operationGenerationRef.current
    const previousWatch = watchPromiseRef.current
    setBusyOperation('watch')
    setWatchStatus('starting')
    setWatchMessage(previousWatch ? 'Waiting for the previous watch to finish cleanup…' : 'Starting watch from the observed snapshot…')
    if (previousWatch) {
      await waitForWatchSettlement(previousWatch)
      if (!operationIsCurrent(operationId)) return
    }

    const controller = new AbortController()
    const watchGeneration = ++watchGenerationRef.current
    watchAbortRef.current = controller
    watchStateRef.current = createClusterWatchState(snapshot)
    setWatchStatus('starting')
    setWatchMessage('Starting watch from the observed snapshot…')
    let watchPromise: Promise<void> | null = null

    try {
      watchPromise = watchCluster({
        kubeconfig,
        context: selectedContext,
        namespace,
        resourceVersions: { ...snapshot.provenance.resourceVersions },
      }, (event) => {
        if (!operationIsCurrent(operationId) || watchGeneration !== watchGenerationRef.current || controller.signal.aborted) return
        if (event.type === 'ERROR') throw new Error('Watch stream failed.')
        const current = watchStateRef.current
        if (!current) return
        const next = applyClusterWatchEvent(current, event)
        watchStateRef.current = next
        if (next.snapshot !== current.snapshot) {
          resetAI()
          setSnapshot(next.snapshot)
          setComparisonNow(Date.now())
        }
        if (event.type === 'RECONNECT') {
          setWatchStatus('reconnecting')
          setWatchMessage('Watch reconnecting. Last observed state is retained.')
        } else {
          setWatchStatus('running')
          setWatchMessage('Watch running. Observed state updates from the API stream.')
        }
      }, controller.signal)
      watchPromiseRef.current = watchPromise
      if (operationIsCurrent(operationId)) setBusyOperation(null)
      await watchPromise
      if (!operationIsCurrent(operationId) || watchGeneration !== watchGenerationRef.current) return
      setWatchStatus('stopped')
      setWatchMessage('Watch ended. Last observed state is retained.')
    } catch {
      if (!operationIsCurrent(operationId) || watchGeneration !== watchGenerationRef.current) return
      if (controller.signal.aborted) {
        setWatchStatus('stopped')
        setWatchMessage('Watch stopped. Last observed state is retained.')
      } else {
        setWatchStatus('error')
        setWatchMessage('Watch failed. Last observed state is retained. Start watch to try again.')
      }
    } finally {
      if (watchPromiseRef.current === watchPromise) watchPromiseRef.current = null
      if (watchGenerationRef.current === watchGeneration) {
        watchAbortRef.current = null
        watchStateRef.current = null
      }
      if (operationIsCurrent(operationId)) setBusyOperation(null)
    }
  }

  async function chooseFile(file: File | undefined) {
    if (!file || busy) return
    setError(null)
    setNotice(null)
    if (file.size > 1024 * 1024) {
      setError('Kubeconfig input is limited to 1 MiB.')
      return
    }
    const operationId = ++operationGenerationRef.current
    resetAI()
    setBusyOperation('file')
    abortRef.current?.abort()
    cancelWatch()
    const previousWatch = watchPromiseRef.current
    setWatchStatus(previousWatch ? 'stopping' : 'stopped')
    setWatchMessage('Preparing the new kubeconfig. Waiting for any prior watch cleanup…')
    try {
      if (previousWatch) {
        await waitForWatchSettlement(previousWatch)
        if (!operationIsCurrent(operationId)) return
      }
      setWatchStatus('stopped')
      const text = await file.text()
      if (!operationIsCurrent(operationId)) return
      if (text.length > 1024 * 1024) throw new Error('Kubeconfig input is limited to 1 MiB.')
      const available = await listClusterContexts(text)
      if (!operationIsCurrent(operationId)) return
      if (available.length === 0) throw new Error('No usable contexts were found in this kubeconfig.')
      setWatchMessage('Watch stopped for the new kubeconfig. Read a snapshot before restarting.')
      setKubeconfig(text)
      setContexts(available)
      setSelectedContext(available[0]!.name)
      setNamespace(available[0]!.namespace)
      setSnapshot(null)
      setTelemetryResult(null)
      setNotice(`Loaded ${available.length} ${available.length === 1 ? 'context' : 'contexts'} without storing the kubeconfig.`)
    } catch (reason) {
      if (!operationIsCurrent(operationId)) return
      setError(reason instanceof Error ? reason.message : 'The kubeconfig could not be read safely.')
    } finally {
      if (operationIsCurrent(operationId)) setBusyOperation(null)
    }
  }

  async function readSnapshot() {
    if (!kubeconfig || !selectedContext || busy) return
    const operationId = ++operationGenerationRef.current
    setBusyOperation('snapshot')
    setError(null)
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    cancelWatch()
    const previousWatch = watchPromiseRef.current
    setWatchStatus(previousWatch ? 'stopping' : 'stopped')
    setWatchMessage(previousWatch ? 'Waiting for watch cleanup before refreshing the snapshot…' : 'Watch stopped for snapshot refresh. Last observed state is retained.')
    try {
      if (previousWatch) {
        await waitForWatchSettlement(previousWatch)
        if (!operationIsCurrent(operationId)) return
      }
      setWatchStatus('stopped')
      const result = await snapshotCluster({ kubeconfig, context: selectedContext, namespace }, controller.signal)
      if (!operationIsCurrent(operationId)) return
      resetAI()
      setSnapshot(result)
      setComparisonNow(Date.now())
      setWatchMessage('Watch stopped. Start watch to update this observed snapshot.')
      setNotice(`Observed ${result.resources.length} resources from the selected API server.`)
    } catch (reason) {
      if (!operationIsCurrent(operationId)) return
      setError(reason instanceof Error ? reason.message : 'The cluster snapshot could not be read safely.')
    } finally {
      if (abortRef.current === controller) abortRef.current = null
      if (operationIsCurrent(operationId)) setBusyOperation(null)
    }
  }

  async function disconnect() {
    if (busy) return
    const operationId = ++operationGenerationRef.current
    setBusyOperation('disconnect')
    setError(null)
    setNotice('Disconnecting…')
    resetAI()
    setKubeconfig('')
    setTelemetryResult(null)
    abortRef.current?.abort()
    cancelWatch()
    const previousWatch = watchPromiseRef.current
    setWatchStatus(previousWatch ? 'stopping' : 'stopped')
    setWatchMessage(previousWatch ? 'Waiting for watch cleanup before disconnecting…' : 'Watch stopped.')
    try {
      if (previousWatch) {
        await waitForWatchSettlement(previousWatch)
        if (!operationIsCurrent(operationId)) return
      }
      try {
        await disconnectCluster()
      } catch {
        // Local credential/state cleanup still proceeds if the helper is already unavailable.
      }
      if (!operationIsCurrent(operationId)) return
      setContexts([])
      setSelectedContext('')
      setNamespace('')
      setSnapshot(null)
      setTelemetryResult(null)
      setWatchStatus('stopped')
      setWatchMessage('Watch stopped.')
      setNotice('Disconnected. Observed state and the in-memory kubeconfig were cleared.')
      if (fileRef.current) fileRef.current.value = ''
    } finally {
      if (operationIsCurrent(operationId)) setBusyOperation(null)
    }
  }

  return (
    <main className="cluster-workbench" aria-label="Cluster Explorer">
      <header className="cluster-heading">
        <div>
          <span className="eyebrow">Read-only observed state</span>
          <h1>Cluster Explorer</h1>
          <p>Discovery, Get, List and Watch only. Kubeconfigs stay in memory and are never shown or persisted.</p>
        </div>
        <span className={`helper-status ${helperState}`}>
          {helperState === 'checking' ? 'Checking cluster helper…' : helperState === 'ready' ? 'Cluster helper connected' : 'Cluster helper unavailable'}
        </span>
      </header>
      {helperState === 'unavailable' && (
        <div className="stale-banner" role="status">
          <AlertTriangle size={17} aria-hidden="true" />
          <span>Cluster helper is unavailable. Start KubeCanvas with the cluster helper enabled.</span>
        </div>
      )}
      <section className="cluster-connection" aria-label="Cluster connection">
        <div className="cluster-file-actions">
          <button className="button secondary" type="button" disabled={busy} onClick={() => fileRef.current?.click()}>
            <Upload size={15} aria-hidden="true" /> Choose kubeconfig
          </button>
          <input
            ref={fileRef}
            className="visually-hidden"
            type="file"
            disabled={busy}
            accept=".yaml,.yml,.conf,.config"
            aria-label="Choose kubeconfig file"
            onChange={(event) => void chooseFile(event.target.files?.[0])}
          />
          {kubeconfig && <span className="cluster-credential-state">In memory only · not displayed</span>}
        </div>
        {contexts.length > 0 && (
          <div className="cluster-options">
            <label>Context<select value={selectedContext} disabled={busy || watchActive} onChange={(event) => {
              const next = contexts.find((candidate) => candidate.name === event.target.value)
              resetAI()
              setSelectedContext(event.target.value)
              setNamespace(next?.namespace ?? '')
              setSnapshot(null)
              setTelemetryResult(null)
              setWatchStatus('stopped')
              setWatchMessage('Watch stopped. Read a snapshot for the new selection.')
            }}>
              {contexts.map((candidate) => <option key={candidate.name} value={candidate.name}>{candidate.name}</option>)}
            </select></label>
            <label>Namespace (optional)<input value={namespace} disabled={busy || watchActive} onChange={(event) => {
              resetAI()
              setNamespace(event.target.value)
              setSnapshot(null)
              setTelemetryResult(null)
              setWatchStatus('stopped')
              setWatchMessage('Watch stopped. Read a snapshot for the new selection.')
            }} placeholder="All namespaces" /></label>
            <div className="cluster-action-buttons">
              <button className="button primary" type="button" disabled={!selectedContext || busy} onClick={() => void readSnapshot()}>
                <Plug size={15} aria-hidden="true" />{busyOperation === 'snapshot' ? 'Reading…' : snapshot ? 'Refresh snapshot' : 'Read cluster snapshot'}
              </button>
              <button className="button secondary" type="button" disabled={busy} onClick={() => void disconnect()}>
                <Unplug size={15} aria-hidden="true" /> Disconnect
              </button>
            </div>
          </div>
        )}
        {context && <span className="cluster-context-detail">Cluster: {context.cluster}{context.namespace ? ` · default namespace: ${context.namespace}` : ''}</span>}
        {notice && <p className="cluster-notice" role="status">{notice}</p>}
        {error && <p className="cluster-error" role="alert">{error}</p>}
      </section>
      {snapshot && graph ? (
        <section className="cluster-snapshot" aria-label="Observed snapshot">
          <div className="cluster-watch" aria-label="Cluster watch controls">
            <div className="cluster-watch-controls">
              <button className="button primary" type="button" disabled={!kubeconfig || busy || watchActive} onClick={() => void startWatch()}>Start watch</button>
              <button className="button secondary" type="button" disabled={busy || !watchActive || watchStatus === 'stopping'} onClick={() => void stopWatch()}>Stop watch</button>
              <span className={`cluster-watch-status ${watchStatus}`} data-watch-status={watchStatus}>Watch status: {watchStatus}</span>
            </div>
            <p className={`cluster-watch-message ${watchStatus}`} role={watchStatus === 'error' ? 'alert' : 'status'}>{watchMessage}</p>
          </div>
          <div className="cluster-provenance">
            <strong>{snapshot.provenance.serverVersion}</strong>
            <span>Observed at {snapshot.provenance.observedAt}</span>
            <span>Collection {snapshot.provenance.collectionStartedAt} → {snapshot.provenance.collectionCompletedAt}</span>
          </div>
          {snapshot.warnings.length > 0 && <ul className="cluster-warnings">{snapshot.warnings.map((warning, index) => <li key={`${warning.code}-${index}`}>{warning.code}</li>)}</ul>}
          {kubeconfig && <TelemetryPanel result={telemetryResult} traffic={telemetryTraffic} onResultChange={setTelemetryResult} />}
          {graph.nodes.length > 0 ? <ObservedGraphCanvas graph={graph} drift={drift} theme={theme} telemetryEdges={telemetryTraffic.edges} /> : <div className="empty-state"><strong>No observed resources in this snapshot.</strong><p>This is an API result, not a healthy empty cluster claim.</p></div>}
          {graph.diagnostics.length > 0 && <ul className="cluster-diagnostics">{graph.diagnostics.map((diagnostic) => <li key={diagnostic.id}>{diagnostic.message}</li>)}</ul>}
          <section className="cluster-drift" aria-labelledby="drift-heading">
            <div className="drift-heading-line">
              <h2 id="drift-heading">Desired / observed drift</h2>
              {desiredAnalysis && !desiredAnalysis.valid && <span className="drift-partial">Partial comparison</span>}
            </div>
            {snapshotStale && <p className="drift-snapshot-stale" role="status">Stale snapshot: observed at {snapshot.provenance.observedAt}. Refresh the API snapshot before treating any comparison as current, including desired-only, empty, or unavailable comparisons.</p>}
            {desiredAnalysis && drift ? (
              <>
                {!desiredAnalysis.valid && <p className="drift-partial-explanation" role="status">The desired analysis is invalid. Only its parsed resources are compared; this is not a complete desired-state result.</p>}
                <div className="drift-summary-line">
                  <strong>{drift.summary.headline}</strong>
                  <span>Comparison refreshed {new Date(comparisonNow).toLocaleTimeString()}</span>
                </div>
                <p className="drift-explanation">Unknown observed-only fields are not confirmed drift. They may be API defaults, webhook changes, or other fields absent from desired YAML. Values are omitted.</p>
                <div className="cluster-table-scroll drift-table-scroll" tabIndex={0} aria-label="Desired and observed drift table">
                  <table>
                    <caption className="visually-hidden">Canonical resource identity, drift state, changed paths, and unexplained observed-only paths. Values are omitted.</caption>
                    <thead><tr><th>Canonical identity</th><th>State</th><th>Changed paths</th><th>Unknown observed-only paths</th></tr></thead>
                    <tbody>{drift.entries.map((entry) => <tr key={entry.id} data-drift-state={entry.status}>
                      <td>{entry.id}</td>
                      <td><span className={`drift-badge ${entry.status}`}>{entry.status}</span></td>
                      <td>{entry.changedPaths.length > 0 ? <ul className="drift-paths">{entry.changedPaths.map((path) => <li key={path}><code>{path}</code></li>)}</ul> : 'None'}</td>
                      <td>{entry.unknownPaths.length > 0 ? <ul className="drift-paths">{entry.unknownPaths.map((path) => <li key={path}><code>{path}</code></li>)}</ul> : 'None'}</td>
                    </tr>)}</tbody>
                  </table>
                </div>
              </>
            ) : <p className="drift-explanation" role="status">Desired analysis is not ready. No drift conclusion is available; observed API evidence remains unchanged.</p>}
          </section>
          <AIAssistantPanel
            entries={drift?.entries ?? NO_DRIFT_ENTRIES}
            telemetryResult={telemetryResult}
            resetKey={aiResetKey}
          />
          <details className="cluster-resource-details">
            <summary>Inspect {sortedResources.length} observed resources</summary>
            <div className="cluster-table-scroll" tabIndex={0} aria-label="Observed resources table">
              <table>
                <thead><tr><th>Kind</th><th>Name</th><th>Namespace</th><th>UID</th><th>Resource version</th><th>Phase</th></tr></thead>
                <tbody>{sortedResources.map((resource) => <tr key={resource.id}>
                  <td>{resource.kind}</td><td>{resource.name}</td><td>{resource.namespace || 'Cluster scoped'}</td><td>{resource.uid}</td><td>{resource.resourceVersion}</td><td>{phase(resource)}</td>
                </tr>)}</tbody>
              </table>
            </div>
          </details>
          <button className="button secondary" type="button" disabled={busy} onClick={() => void readSnapshot()}><RefreshCw size={14} aria-hidden="true" /> Refresh</button>
        </section>
      ) : (
        <div className="cluster-empty">
          <strong>No observed snapshot</strong>
          <p>Select a kubeconfig and context to read actual API objects. Static status, simulations, and desired state are not presented as observed evidence.</p>
        </div>
      )}
    </main>
  )
}
