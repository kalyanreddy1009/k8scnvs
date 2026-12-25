// SPDX-License-Identifier: AGPL-3.0-only
import { useWorkspaceStore } from '../store/workspace'
import type { ConfigurationChangeSummary } from '../core'

export function ChangeSummaryNotice({ summary: providedSummary, removedRelationshipLabel = 'Disconnected relationships (Simulated overlay)' }: {
  summary?: ConfigurationChangeSummary
  removedRelationshipLabel?: string
}) {
  const storedSummary = useWorkspaceStore((state) => state.changeSummary)
  const summary = providedSummary ?? storedSummary
  if (!summary) return null
  const nothingChanged = summary.details.length === 0 && summary.removedEdgeIds.length === 0
  if (!providedSummary && nothingChanged) return null
  return (
    <section className="change-summary" aria-label="What changed" role="status">
      <strong>What changed</strong>
      <p title={summary.headline}>{summary.headline}</p>
      <details>
        <summary>Review the graph diff ({summary.details.length} {summary.details.length === 1 ? 'detail' : 'details'})</summary>
        <ul>
          {summary.details.map((detail, index) => <li key={`${index}-${detail}`}>{detail}</li>)}
        </ul>
      </details>
      {summary.removedEdgeIds.length > 0 && (
        <div className="disconnected-overlay">
          <strong>{removedRelationshipLabel}</strong>
          <ul>
            {summary.removedEdgeIds.map((id) => <li key={id}>{id}</li>)}
          </ul>
        </div>
      )}
    </section>
  )
}
