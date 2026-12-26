// SPDX-License-Identifier: AGPL-3.0-only

/** Past this many at once, motion says nothing and costs frames, so large imports stay still. */
export const ARRIVAL_LIMIT = 40
/** Longer than the longest arrival, delay and pulse included. Each arrival is forgotten this long after it began. */
export const ARRIVAL_MS = 2000

/** Which ids are new, each with its place in the order. */
export function arrivals(
  previous: ReadonlySet<string> | null,
  current: readonly string[],
  limit = ARRIVAL_LIMIT,
): ReadonlyMap<string, number> {
  const added = [...new Set(current)].filter((id) => !previous?.has(id))
  return new Map(added.length > limit ? [] : added.map((id, order) => [id, order]))
}

export interface DiagramItems {
  nodes: ReadonlyArray<{ id: string }>
  edges: ReadonlyArray<{ id: string }>
}

/** What a diagram held when it was last on screen. */
export interface DiagramIds {
  nodes: ReadonlySet<string>
  edges: ReadonlySet<string>
}

export interface Arrivals {
  nodes: ReadonlyMap<string, number>
  edges: ReadonlyMap<string, number>
}

export const NO_ARRIVALS: Arrivals = { nodes: new Map(), edges: new Map() }

const idsOf = (items: ReadonlyArray<{ id: string }>) => items.map((item) => item.id)

export function idsOfDiagram(graph: DiagramItems): DiagramIds {
  return { nodes: new Set(idsOf(graph.nodes)), edges: new Set(idsOf(graph.edges)) }
}

/** One shared object for "nothing", so that nothing new never looks like a change. */
function orNone(found: Arrivals): Arrivals {
  return found.nodes.size === 0 && found.edges.size === 0 ? NO_ARRIVALS : found
}

/** What `graph` has that the diagram last shown for the same project did not. `shown` is null for a new project. */
export function diagramArrivals(shown: DiagramIds | null, graph: DiagramItems): Arrivals {
  if (graph.nodes.length === 0) return NO_ARRIVALS
  return orNone({
    nodes: arrivals(shown?.nodes ?? null, idsOf(graph.nodes)),
    // A first diagram appears whole. Only a link added to it later is worth drawing.
    edges: shown ? arrivals(shown.edges, idsOf(graph.edges)) : NO_ARRIVALS.edges,
  })
}

/** Whether every card of `graph` has been given its place on the canvas. */
export function isLaidOut(graph: DiagramItems, placed: ReadonlyArray<{ id: string }>): boolean {
  const ids = new Set(idsOf(placed))
  return graph.nodes.every((node) => ids.has(node.id))
}

/** Forgets what has left the diagram. The same object comes back when everything is still there. */
export function pruneArrivals(batch: Arrivals, graph: DiagramItems): Arrivals {
  const present = idsOfDiagram(graph)
  const keep = (found: ReadonlyMap<string, number>, ids: ReadonlySet<string>) =>
    new Map([...found].filter(([id]) => ids.has(id)))
  const nodes = keep(batch.nodes, present.nodes)
  const edges = keep(batch.edges, present.edges)
  return nodes.size === batch.nodes.size && edges.size === batch.edges.size ? batch : orNone({ nodes, edges })
}

export function mergeArrivals(batches: readonly Arrivals[]): Arrivals {
  if (batches.length < 2) return batches[0] ?? NO_ARRIVALS
  return {
    nodes: new Map(batches.flatMap((batch) => [...batch.nodes])),
    edges: new Map(batches.flatMap((batch) => [...batch.edges])),
  }
}
