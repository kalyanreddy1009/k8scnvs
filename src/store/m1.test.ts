// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import {
  createWorkspaceStore,
  selectDisplayedGraph,
  selectShowingLastValid,
} from './workspace'

describe('M1.11 imports never show the previous project graph', () => {
  it('clears the previous graph immediately and shows no valid configuration after an invalid import', () => {
    const store = createWorkspaceStore()
    expect(selectDisplayedGraph(store.getState()).nodes.length).toBeGreaterThan(0)

    store.getState().importSource('broken.yaml', 'apiVersion: v1\nkind: Pod\nmetadata:\n  name: [broken')

    expect(selectDisplayedGraph(store.getState()).nodes).toEqual([])

    store.getState().analyzeNow()
    const state = store.getState()
    expect(state.currentAnalysis?.valid).toBe(false)
    expect(selectDisplayedGraph(state).nodes).toEqual([])
    expect(state.lastValidAnalysis).toBeNull()
    expect(selectShowingLastValid(state)).toBe(false)
  })

  it('does not flash the old project while a valid import is being analyzed', () => {
    const store = createWorkspaceStore()
    const previousGraph = selectDisplayedGraph(store.getState())

    store.getState().importSource('new.yaml', `apiVersion: v1
kind: ConfigMap
metadata:
  name: new-project
`)

    expect(selectDisplayedGraph(store.getState()).nodes).toEqual([])
    expect(selectDisplayedGraph(store.getState())).not.toBe(previousGraph)

    store.getState().analyzeNow()
    const nodes = selectDisplayedGraph(store.getState()).nodes
    expect(nodes).toHaveLength(1)
    expect(nodes[0]?.name).toBe('new-project')
  })
})
