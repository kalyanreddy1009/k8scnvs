// SPDX-License-Identifier: AGPL-3.0-only
import { ChangeSummaryNotice } from './ChangeSummaryNotice'
import { ComparisonCanvas } from './ComparisonCanvas'
import type { RenderComparison } from '../rendering/compare'

export function RenderDiffGraph({ comparison, theme }: {
  comparison: RenderComparison
  theme: 'dark' | 'light'
}) {
  return (
    <section className="render-diff" aria-label="Rendered architecture comparison">
      <ChangeSummaryNotice summary={comparison.summary} removedRelationshipLabel="Removed relationships (Rendered comparison)" />
      <div className="render-diff-legend" aria-label="Comparison legend">
        {(['added', 'removed', 'modified', 'unchanged'] as const).map((status) => <span className={status} key={status}>{status}</span>)}
      </div>
      <ComparisonCanvas nodes={comparison.nodes} edges={comparison.edges} theme={theme} label="Rendered comparison diagram" />
    </section>
  )
}
