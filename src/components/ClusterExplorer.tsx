import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Plug, RefreshCw, Unplug, Upload } from 'lucide-react'
import { checkClusterHealth, disconnectCluster, listClusterContexts, snapshotCluster } from '../cluster/client'
import type { ClusterContext, ClusterSnapshot } from '../cluster/types'
import { buildObservedGraph } from '../observed/observedGraph'
import type { ResourceGraph } from '../core'
import { ObservedGraphCanvas } from './ObservedGraphCanvas'
import '../styles/cluster.css'

type HelperState = 'checking' | 'ready' | 'unavailable'

function phase(resource: ClusterSnapshot['resources'][number]): string {
  const status = resource.raw.status
  return status && typeof status === 'object' && 'phase' in status ? String(status.phase) : 'Not reported'
}

export function ClusterExplorer({ theme }: { theme: 'dark' | 'light' }) {
  const [helperState, setHelperState] = useState<HelperState>('checking')
  const [kubeconfig, setKubeconfig] = useState('')
  const [contexts, setContexts] = useState<ClusterContext[]>([])
  const [selectedContext, setSelectedContext] = useState('')
  const [namespace, setNamespace] = useState('')
  const [snapshot, setSnapshot] = useState<ClusterSnapshot | null>(null)
  const [graph, setGraph] = useState<ResourceGraph | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)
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

  useEffect(() => () => {
    abortRef.current?.abort()
  }, [])

  const context = contexts.find((candidate) => candidate.name === selectedContext)
  const sortedResources = useMemo(() => snapshot?.resources.slice().sort((left, right) =>
    `${left.kind}/${left.namespace}/${left.name}`.localeCompare(`${right.kind}/${right.namespace}/${right.name}`),
  ) ?? [], [snapshot])

  async function chooseFile(file: File | undefined) {
    if (!file) return
    setError(null)
    setNotice(null)
    if (file.size > 1024 * 1024) {
      setError('Kubeconfig input is limited to 1 MiB.')
      return
    }
    setBusy(true)
    try {
      const text = await file.text()
      if (text.length > 1024 * 1024) throw new Error('Kubeconfig input is limited to 1 MiB.')
      const available = await listClusterContexts(text)
      if (available.length === 0) throw new Error('No usable contexts were found in this kubeconfig.')
      setKubeconfig(text)
      setContexts(available)
      setSelectedContext(available[0]!.name)
      setNamespace(available[0]!.namespace)
      setSnapshot(null)
      setGraph(null)
      setNotice(`Loaded ${available.length} ${available.length === 1 ? 'context' : 'contexts'} without storing the kubeconfig.`)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The kubeconfig could not be read safely.')
    } finally {
      setBusy(false)
    }
  }

  async function readSnapshot() {
    if (!kubeconfig || !selectedContext || busy) return
    const controller = new AbortController()
    abortRef.current = controller
    setBusy(true)
    setError(null)
    try {
      const result = await snapshotCluster({ kubeconfig, context: selectedContext, namespace }, controller.signal)
      setSnapshot(result)
      setGraph(buildObservedGraph(result.resources))
      setNotice(`Observed ${result.resources.length} resources from the selected API server.`)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The cluster snapshot could not be read safely.')
    } finally {
      setBusy(false)
      abortRef.current = null
    }
  }

  async function disconnect() {
    abortRef.current?.abort()
    try {
      await disconnectCluster()
    } catch {
      // Local credential/state cleanup still proceeds if the helper is already unavailable.
    }
    setKubeconfig('')
    setContexts([])
    setSelectedContext('')
    setNamespace('')
    setSnapshot(null)
    setGraph(null)
    setNotice('Disconnected. Observed state and the in-memory kubeconfig were cleared.')
    setError(null)
    if (fileRef.current) fileRef.current.value = ''
  }

  return (
    <main className="cluster-workbench" aria-label="Cluster Explorer">
      <header className="cluster-heading">
        <div>
          <span className="eyebrow">Read-only observed state</span>
          <h1>Cluster Explorer</h1>
          <p>Discovery, Get and List only. Kubeconfigs stay in memory and are never shown or persisted.</p>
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
            accept=".yaml,.yml,.conf,.config"
            aria-label="Choose kubeconfig file"
            onChange={(event) => void chooseFile(event.target.files?.[0])}
          />
          {kubeconfig && <span className="cluster-credential-state">In memory only · not displayed</span>}
        </div>
        {contexts.length > 0 && (
          <div className="cluster-options">
            <label>Context<select value={selectedContext} onChange={(event) => {
              const next = contexts.find((candidate) => candidate.name === event.target.value)
              setSelectedContext(event.target.value)
              setNamespace(next?.namespace ?? '')
            }}>
              {contexts.map((candidate) => <option key={candidate.name} value={candidate.name}>{candidate.name}</option>)}
            </select></label>
            <label>Namespace (optional)<input value={namespace} onChange={(event) => setNamespace(event.target.value)} placeholder="All namespaces" /></label>
            <div className="cluster-action-buttons">
              <button className="button primary" type="button" disabled={!selectedContext || busy} onClick={() => void readSnapshot()}>
                <Plug size={15} aria-hidden="true" />{busy ? 'Reading…' : snapshot ? 'Refresh snapshot' : 'Read cluster snapshot'}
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
          <div className="cluster-provenance">
            <strong>{snapshot.provenance.serverVersion}</strong>
            <span>Observed at {snapshot.provenance.observedAt}</span>
            <span>Collection {snapshot.provenance.collectionStartedAt} → {snapshot.provenance.collectionCompletedAt}</span>
          </div>
          {snapshot.warnings.length > 0 && <ul className="cluster-warnings">{snapshot.warnings.map((warning, index) => <li key={`${warning.code}-${index}`}>{warning.code}</li>)}</ul>}
          {graph.nodes.length > 0 ? <ObservedGraphCanvas graph={graph} theme={theme} /> : <div className="empty-state"><strong>No observed resources in this snapshot.</strong><p>This is an API result, not a healthy empty cluster claim.</p></div>}
          {graph.diagnostics.length > 0 && <ul className="cluster-diagnostics">{graph.diagnostics.map((diagnostic) => <li key={diagnostic.id}>{diagnostic.message}</li>)}</ul>}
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
