// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { X } from 'lucide-react'
import type { ConfigurationChangeSummary } from '../core'
import { useWorkspaceStore } from '../store/workspace'

/** What the last edit did, kept in the status bar so that nothing above it moves when it appears. */
export function ChangeSummaryStatus() {
  const summary = useWorkspaceStore((state) => state.changeSummary)
  const [dismissed, setDismissed] = useState<ConfigurationChangeSummary | null>(null)
  if (!summary || summary === dismissed) return null
  if (summary.details.length === 0 && summary.removedEdgeIds.length === 0) return null

  return (
    <section className="change-summary change-status" aria-label="What changed" role="status">
      <p title={summary.headline}>{summary.headline}</p>
      {summary.details.length > 0 && (
        // Keyed, so the list for a new change never opens by itself.
        <details key={summary.headline}>
          <summary>Review changes ({summary.details.length})</summary>
          <ul>
            {summary.details.map((detail, index) => <li key={`${index}-${detail}`}>{detail}</li>)}
          </ul>
        </details>
      )}
      <button className="icon-button" type="button" onClick={() => setDismissed(summary)} aria-label="Dismiss what changed" title="Dismiss">
        <X size={14} aria-hidden="true" />
      </button>
    </section>
  )
}
