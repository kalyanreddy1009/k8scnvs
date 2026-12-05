import { useWorkspaceStore } from '../store/workspace'

export function ChangeSummaryNotice() {
  const summary = useWorkspaceStore((state) => state.changeSummary)
  if (!summary) return null
  return (
    <section className="change-summary" aria-label="What changed" role="status">
      <strong>What changed</strong>
      <p>{summary.headline}</p>
      <details>
        <summary>Review the graph diff ({summary.details.length} {summary.details.length === 1 ? 'detail' : 'details'})</summary>
        <ul>
          {summary.details.map((detail, index) => <li key={`${index}-${detail}`}>{detail}</li>)}
        </ul>
      </details>
      {summary.removedEdgeIds.length > 0 && (
        <div className="disconnected-overlay">
          <strong>Disconnected relationships (Simulated overlay)</strong>
          <ul>
            {summary.removedEdgeIds.map((id) => <li key={id}>{id}</li>)}
          </ul>
        </div>
      )}
    </section>
  )
}
