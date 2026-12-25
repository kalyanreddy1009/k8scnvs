// SPDX-License-Identifier: AGPL-3.0-only
import type { ResourceGraph } from '../core'
import { relationshipTypes } from './graphUtils'

/** Explains only the lines that are on the canvas right now. */
export function GraphLegend({ graph }: { graph: ResourceGraph }) {
  const provenances = (['declared', 'expected', 'observed'] as const).filter((kind) => graph.nodes.some((node) => node.provenance === kind))
  return (
    <>
      {provenances.map((kind) => (
        <span key={kind}><i className={`legend-node ${kind}`} aria-hidden="true" />{kind}</span>
      ))}
      {relationshipTypes(graph.edges).map((type) => (
        <span key={type}><i className={`legend-edge ${type}`} aria-hidden="true" />{type}<span className="visually-hidden"> relationship</span></span>
      ))}
    </>
  )
}
