// SPDX-License-Identifier: AGPL-3.0-only
import type { NamespaceBoundaryData } from './namespaceBoundaries'

export function NamespaceBoundaryView({ data }: { data: NamespaceBoundaryData }) {
  return (
    <div className="namespace-boundary">
      <button type="button" onClick={data.onToggle} aria-expanded={!data.collapsed}>
        {data.collapsed ? 'Expand' : 'Collapse'} {data.label}
      </button>
    </div>
  )
}
