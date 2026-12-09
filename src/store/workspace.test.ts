// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import {
  createWorkspaceStore,
  DEFAULT_SOURCE,
  selectDisplayedGraph,
  selectShowingLastValid,
} from './workspace'

describe('workspace analysis snapshots', () => {
  it('commits a valid analysis to the current and displayed graphs', () => {
    const store = createWorkspaceStore()
    const previousGraph = selectDisplayedGraph(store.getState())

    store.getState().setSource(DEFAULT_SOURCE.replace('replicas: 3', 'replicas: 5'))
    store.getState().analyzeNow()

    const state = store.getState()
    expect(state.currentAnalysis?.valid).toBe(true)
    expect(state.lastValidAnalysis).toBe(state.currentAnalysis)
    expect(selectDisplayedGraph(state)).toBe(state.currentAnalysis!.graph)
    expect(selectDisplayedGraph(state)).not.toBe(previousGraph)
    expect(
      state.currentAnalysis!.graph.nodes.find(
        (node) => node.kind === 'Deployment' && node.name === 'storefront',
      )?.replicas,
    ).toBe(5)
    expect(selectShowingLastValid(state)).toBe(false)
  })

  it('retains the last valid graph and exposes diagnostics for invalid source', () => {
    const store = createWorkspaceStore()
    const validState = store.getState()
    const validGraph = selectDisplayedGraph(validState)

    store.getState().setSource(`${DEFAULT_SOURCE}\ninvalid: [`)
    store.getState().analyzeNow()

    const state = store.getState()
    expect(state.currentAnalysis?.valid).toBe(false)
    expect(state.currentAnalysis?.diagnostics.length).toBeGreaterThan(0)
    expect(state.lastValidAnalysis).not.toBe(validState.lastValidAnalysis)
    expect(selectDisplayedGraph(state).nodes.map((node) => node.id).sort()).toEqual(
      validGraph.nodes.map((node) => node.id).sort(),
    )
    expect(selectDisplayedGraph(state).nodes.find((node) => node.kind === 'Service')?.stale).toBe(true)
    expect(selectDisplayedGraph(state).edges.filter((edge) => edge.type === 'selector').every((edge) => edge.stale)).toBe(true)
    expect(selectShowingLastValid(state)).toBe(true)
  })

  it('recovers by replacing the retained graph after a valid edit', () => {
    const store = createWorkspaceStore()
    store.getState().setSource(`${DEFAULT_SOURCE}\ninvalid: [`)
    store.getState().analyzeNow()
    const retainedGraph = selectDisplayedGraph(store.getState())

    store.getState().setSource(DEFAULT_SOURCE.replace('replicas: 3', 'replicas: 4'))
    store.getState().analyzeNow()

    const state = store.getState()
    expect(state.currentAnalysis?.valid).toBe(true)
    expect(state.lastValidAnalysis).toBe(state.currentAnalysis)
    expect(selectDisplayedGraph(state)).toBe(state.currentAnalysis!.graph)
    expect(selectDisplayedGraph(state)).not.toBe(retainedGraph)
    expect(selectShowingLastValid(state)).toBe(false)
    expect(
      state.currentAnalysis!.graph.nodes.find(
        (node) => node.kind === 'Deployment' && node.name === 'storefront',
      )?.replicas,
    ).toBe(4)
  })
})
