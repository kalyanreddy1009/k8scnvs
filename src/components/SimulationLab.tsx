// SPDX-License-Identifier: AGPL-3.0-only
import { useMemo, useState } from 'react'
import { Activity, CircleX, Cpu, FileWarning, HardDrive, Layers, Network } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { isCurrentAnalysis, podsInGraph, simulateScenario, simulationFocus } from '../core'
import type { SimulationInput, SimulationResult, SimulationScenario } from '../core'
import { useWorkspaceStore } from '../store/workspace'
import '../styles/simulation-stage.css'
import { ChangeSummaryNotice } from './ChangeSummaryNotice'
import { SimulationGraph } from './SimulationGraph'
import { SimulationSteps } from './SimulationSteps'
import { SourceEditor } from './SourceEditor'
import { useStepPlayback } from './useStepPlayback'

const scenarios: Array<{ id: SimulationScenario; label: string; icon: LucideIcon }> = [
  { id: 'scaling', label: 'Replica scaling', icon: Layers },
  { id: 'pod-failure', label: 'Pod failure', icon: CircleX },
  { id: 'scheduling', label: 'Scheduling', icon: Cpu },
  { id: 'networking', label: 'Networking', icon: Network },
  { id: 'storage', label: 'Storage', icon: HardDrive },
  { id: 'configuration-errors', label: 'Configuration errors', icon: FileWarning },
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
  const steps = useMemo(() => result?.steps ?? [], [result])
  // A new key starts the steps again: a different scenario, resource, or outcome. Retyping the same number does not.
  const playback = useStepPlayback(steps.length, `${scenario}|${selectedResourceId}|${result?.summary ?? ''}`)
  const focus = useMemo(() => {
    if (!result || !analysis || !steps[playback.active]) return []
    return simulationFocus(steps[playback.active]!.id, result, analysis.graph)
  }, [result, analysis, steps, playback.active])

  const chooseScenario = (next: SimulationScenario) => {
    setScenario(next)
    setResourceId('')
    setTypedReplicas(null)
  }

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
      <div className="simulation-scenarios" role="radiogroup" aria-label="Scenario">
        {scenarios.map(({ id, label, icon: Icon }) => (
          <label key={id} className={`scenario-choice${scenario === id ? ' chosen' : ''}`}>
            <input
              type="radio"
              name="simulation-scenario"
              className="scenario-input"
              value={id}
              checked={scenario === id}
              onChange={() => chooseScenario(id)}
            />
            <Icon size={16} aria-hidden="true" />
            <span>{label}</span>
          </label>
        ))}
      </div>
      <div className="simulation-controls">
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
      <p className="simulation-boundary"><strong>Simulated</strong> only. Your YAML does not change, and nothing here is read from a real cluster.</p>
      {showEditor && <section className="simulation-editor"><SourceEditor theme={theme} /></section>}
      <ChangeSummaryNotice />
      {outcome.error && <div className="lab-notice" role="alert">{outcome.error}</div>}
      {result && (
        <div className="simulation-results">
          <section className="simulation-explanation" aria-label={`${result.label} explanation`}>
            <div className="simulation-summary">
              <span className="simulation-badge">{result.label}</span>
              <h2>{result.summary}</h2>
            </div>
            <SimulationSteps steps={steps} playback={playback} />
          </section>
          <SimulationGraph before={analysis!.graph} result={result} theme={theme} focus={focus} />
        </div>
      )}
    </main>
  )
}
