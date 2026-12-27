// SPDX-License-Identifier: AGPL-3.0-only
import { useMemo } from 'react'
import type { ResourceGraph, SimulationResult } from '../core'
import type { RenderNodeStatus } from '../rendering/compare'
import { ComparisonCanvas } from './ComparisonCanvas'
import { compareGraphs } from './compareGraphs'

const STATUSES: RenderNodeStatus[] = ['added', 'removed', 'modified', 'unchanged']

export function SimulationGraph({ before, result, theme, focus }: {
  before: ResourceGraph
  result: SimulationResult
  theme: 'dark' | 'light'
  /** Cards the active step is about; they stay lit and the rest are dimmed. */
  focus?: readonly string[]
}) {
  const comparison = useMemo(() => compareGraphs(before, result.graph), [before, result.graph])
  // A line's colour and dashes are not enough on their own, so changed relationships say so in their label.
  const edges = useMemo(() => comparison.edges.map((edge) => edge.status === 'unchanged'
    ? edge
    : { ...edge, label: `${edge.relationship.label ?? edge.relationship.type} (${edge.status})` }), [comparison])
  const labels = new Map(result.graph.nodes.map((node) => [node.id, `${node.kind} ${node.name}`]))
  const counts = STATUSES.map((status) => ({ status, count: comparison.nodes.filter((node) => node.status === status).length }))
    .filter(({ count }) => count > 0)
  const edgeChanges = (['added', 'removed'] as const)
    .map((status) => ({ status, count: comparison.edges.filter((edge) => edge.status === status).length }))
    .filter(({ count }) => count > 0)
  const unchanged = edgeChanges.length === 0 && comparison.nodes.every((node) => node.status === 'unchanged')

  return (
    <section className="simulation-graph" aria-label={`${result.label} graph`} tabIndex={0}>
      <h3>{result.label} graph</h3>
      {unchanged && <p className="simulation-unchanged">This scenario changes no resources or relationships.</p>}
      <div className="simulation-legend">
        <ul aria-label="Resources by status">
          {counts.map(({ status, count }) => <li className={status} key={status}>{count} {status}</li>)}
        </ul>
        {edgeChanges.length > 0 && (
          <span>Relationships: {edgeChanges.map(({ status, count }) => `${count} ${status}`).join(', ')}</span>
        )}
      </div>
      {comparison.nodes.length > 0 && (
        <ComparisonCanvas nodes={comparison.nodes} edges={edges} theme={theme} label="Before and after diagram" focus={focus} />
      )}
      <details className="simulation-list">
        <summary>Resources and relationships as a list</summary>
        <div className="simulation-nodes">
          {result.graph.nodes.map((node) => (
            <article key={node.id}>
              <strong>{node.kind} · {node.name}</strong>
              <span>{node.provenance} · {node.namespace || node.scope}</span>
            </article>
          ))}
        </div>
        <h4>Relationships</h4>
        <ul>
          {result.graph.edges.map((edge) => <li key={edge.id}>{labels.get(edge.source) ?? edge.source} → {labels.get(edge.target) ?? edge.target} <span>({edge.type})</span></li>)}
        </ul>
      </details>
    </section>
  )
}
