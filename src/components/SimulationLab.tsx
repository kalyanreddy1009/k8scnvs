// SPDX-License-Identifier: AGPL-3.0-only
import { useMemo, useState } from 'react'
import { Activity } from 'lucide-react'
import { isCurrentAnalysis, podsInGraph, simulateScenario } from '../core'
import type { SimulationInput, SimulationResult, SimulationScenario } from '../core'
import { useWorkspaceStore } from '../store/workspace'
import { ChangeSummaryNotice } from './ChangeSummaryNotice'
import { SimulationGraph } from './SimulationGraph'
import { SourceEditor } from './SourceEditor'

const scenarios: Array<{ id: SimulationScenario; label: string }> = [
  { id: 'scaling', label: 'Replica scaling' },
  { id: 'pod-failure', label: 'Pod failure' },
  { id: 'scheduling', label: 'Scheduling' },
  { id: 'networking', label: 'Networking' },
  { id: 'storage', label: 'Storage' },
  { id: 'configuration-errors', label: 'Configuration errors' },
]

export function SimulationLab({ theme }: { theme: 'dark' | 'light' }) {
  const analysis = useWorkspaceStore((state) => state.currentAnalysis ?? state.lastValidAnalysis)
  const [scenario, setScenario] = useState<SimulationScenario>('scaling')
  const [resourceId, setResourceId] = useState('')
  const [typedReplicas, setTypedReplicas] = useState<string | null>(null)
  const [showEditor, setShowEditor] = useState(false)
  const resources = useMemo(() => {
    if (!analysis) return []
    if (scenario === 'scaling') return analysis.resources.filter((resource) => ['Deployment', 'ReplicaSet', 'StatefulSet'].includes(resource.kind))
    if (scenario === 'pod-failure') return podsInGraph(analysis.graph)
    if (scenario === 'scheduling') return analysis.resources.filter((resource) => resource.kind === 'Pod' || resource.spec.template !== undefined)
    if (scenario === 'networking') return analysis.graph.nodes.filter((node) => ['Ingress', 'Gateway', 'HTTPRoute', 'Service'].includes(node.kind))
    if (scenario === 'storage') return analysis.resources.filter((resource) => resource.kind === 'PersistentVolumeClaim')
    return []
  }, [analysis, scenario])

  const selectedResourceId = resources.some((resource) => resource.id === resourceId) ? resourceId : resources[0]?.id ?? ''

  // Until a number is typed, suggest one that differs from the YAML, so the first result shows a change.
  const declaredReplicas = analysis?.graph.nodes.find((node) => node.id === selectedResourceId)?.replicas
  const replicasText = typedReplicas ?? (declaredReplicas === 2 ? '3' : '2')

  const outcome = useMemo<{ result?: SimulationResult; error?: string }>(() => {
    if (!isCurrentAnalysis(analysis)) return { error: 'Current YAML is invalid or stale. Repair it before running a simulation.' }
    try {
      let input: SimulationInput
      if (scenario === 'scaling') {
        const replicas = replicasText.trim() === '' ? Number.NaN : Number(replicasText)
        if (!Number.isInteger(replicas) || replicas < 0 || replicas > 100) {
          return { error: 'Enter a whole number of replicas from 0 to 100.' }
        }
        input = { scenario, resourceId: selectedResourceId, replicas }
      }
      else if (scenario === 'pod-failure') input = { scenario, resourceId: selectedResourceId }
      else if (scenario === 'configuration-errors') input = { scenario }
      else input = { scenario, resourceId: selectedResourceId || undefined }
      return { result: simulateScenario(analysis, input) }
    } catch (error) {
      return { error: error instanceof Error ? error.message : 'Simulation could not run.' }
    }
  }, [analysis, scenario, selectedResourceId, replicasText])
  const result = outcome.result

  return (
    <main className="simulation-lab" aria-label="Simulation Lab">
      <header className="lab-heading">
        <div>
          <h1><Activity size={24} aria-hidden="true" /> Simulation Lab</h1>
          <p className="lab-subtitle">What-if scenarios. Your YAML stays unchanged.</p>
        </div>
        <button className="button secondary compact-button" type="button" onClick={() => setShowEditor((current) => !current)}>
          {showEditor ? 'Hide YAML editor' : 'Edit current YAML'}
        </button>
      </header>
      <div className="simulation-controls">
        <label>Scenario
          <select value={scenario} onChange={(event) => {
            setScenario(event.target.value as SimulationScenario)
            setResourceId('')
            setTypedReplicas(null)
          }}>
            {scenarios.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.label}</option>)}
          </select>
        </label>
        {scenario !== 'configuration-errors' && (
          <label>Resource
            <select value={selectedResourceId} onChange={(event) => setResourceId(event.target.value)}>
              {resources.length === 0 && <option value="">No applicable resource</option>}
              {resources.map((resource) => <option key={resource.id} value={resource.id}>{resource.kind} · {resource.name}</option>)}
            </select>
          </label>
        )}
        {scenario === 'scaling' && (
          <label>Desired replicas
            <input type="number" min={0} max={100} value={replicasText} onChange={(event) => setTypedReplicas(event.target.value)} />
          </label>
        )}
      </div>
      <p className="simulation-boundary">All outcomes are <strong>Simulated</strong>. Source YAML is unchanged, observed state is not inferred, and simulation overlays are excluded from architecture exports.</p>
      {showEditor && <section className="simulation-editor"><SourceEditor theme={theme} /></section>}
      <ChangeSummaryNotice />
      {outcome.error && <div className="lab-notice" role="alert">{outcome.error}</div>}
      {result && (
        <div className="simulation-results">
          <section className="simulation-explanation" aria-label={`${result.label} explanation`} tabIndex={0}>
            <span className="simulation-badge">{result.label}</span>
            <h2>{result.summary}</h2>
            <ol className="simulation-steps">
              {result.steps.map((step, index) => (
                <li key={step.id} className={step.status}>
                  <span className="step-status">Step {index + 1} · {step.status}</span>
                  <h3>{step.title}</h3>
                  <p>{step.explanation}</p>
                  <ul>{step.evidence.map((evidence) => <li key={evidence}>{evidence}</li>)}</ul>
                </li>
              ))}
            </ol>
          </section>
          <SimulationGraph before={analysis!.graph} result={result} theme={theme} />
        </div>
      )}
    </main>
  )
}
