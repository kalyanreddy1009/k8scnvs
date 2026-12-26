// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ARRIVAL_MS, diagramArrivals, idsOfDiagram, mergeArrivals, NO_ARRIVALS, pruneArrivals } from './graphArrivals'
import type { Arrivals, DiagramIds, DiagramItems } from './graphArrivals'

// Outlives the canvas, so coming back to this page does not play an arrival a second time.
const shownByProject = new Map<string, DiagramIds>()

/**
 * Ends each batch of arrivals a fixed time after it began, so that later edits neither cut it short nor keep it
 * alive. `end` must keep its identity.
 */
export function useExpiry<T>(batches: readonly T[], isDrawn: boolean, end: (batch: T) => void) {
  const timers = useRef(new Map<T, number>())

  useEffect(() => {
    for (const [batch, timer] of timers.current) {
      if (batches.includes(batch)) continue
      window.clearTimeout(timer)
      timers.current.delete(batch)
    }
    // The clock starts once the diagram is on screen, however long the layout took.
    if (!isDrawn) return
    for (const batch of batches) {
      if (timers.current.has(batch)) continue
      timers.current.set(batch, window.setTimeout(() => end(batch), ARRIVAL_MS))
    }
  }, [batches, isDrawn, end])

  useEffect(() => {
    const running = timers.current
    return () => {
      running.forEach((timer) => window.clearTimeout(timer))
      running.clear()
    }
  }, [])
}

/** The batches still arriving once `graph` is shown: what is left of the earlier ones, and what is new. */
function nextBatches(batches: readonly Arrivals[], projectId: string, graph: DiagramItems): readonly Arrivals[] {
  const added = diagramArrivals(shownByProject.get(projectId) ?? null, graph)
  const pruned = batches.map((batch) => pruneArrivals(batch, graph))
  const isUnchanged = added === NO_ARRIVALS && pruned.every((batch, index) => batch === batches[index])
  return isUnchanged ? batches : [...pruned, added].filter((batch) => batch !== NO_ARRIVALS)
}

/**
 * The cards and links that the diagram last shown for this project did not have, until they have had time to arrive.
 * A change of view forgets them at once: cards drawn again by a filter are not new.
 */
export function useArrivals(graph: DiagramItems, projectId: string, view: string, isDrawn: boolean): Arrivals {
  const [state, setState] = useState(() => ({ graph, projectId, view, batches: nextBatches([], projectId, graph) }))
  let current = state
  if (state.graph !== graph || state.projectId !== projectId || state.view !== view) {
    const kept = state.view === view && state.projectId === projectId ? state.batches : []
    const batches = state.graph === graph ? kept : nextBatches(kept, projectId, graph)
    current = { graph, projectId, view, batches }
    setState(current)
  }

  useEffect(() => {
    // An empty diagram, such as one still being read, does not replace what was last seen.
    if (graph.nodes.length > 0) shownByProject.set(projectId, idsOfDiagram(graph))
  }, [graph, projectId])

  const end = useCallback((batch: Arrivals) => {
    setState((latest) => ({ ...latest, batches: latest.batches.filter((other) => other !== batch) }))
  }, [])
  useExpiry(current.batches, isDrawn, end)

  return useMemo(() => mergeArrivals(current.batches), [current.batches])
}
