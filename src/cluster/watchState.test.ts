// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import type {
  ClusterSnapshot,
  ClusterWatchEvent,
  ClusterWatchRelistEvent,
  ClusterWatchResourceEvent,
  ObservedResource,
} from './types'
import { applyClusterWatchEvent, createClusterWatchState } from './watchState'

const observedAt = '2026-12-06T12:00:00Z'

function resource(name: string, resourceVersion = '10', kind = 'ConfigMap'): ObservedResource {
  const apiVersion = kind === 'Deployment' ? 'apps/v1' : 'v1'
  const group = apiVersion === 'v1' ? 'core' : 'apps'
  return {
    id: `${group}/${kind}/default/${name}`,
    apiVersion,
    kind,
    name,
    namespace: 'default',
    uid: `uid-${name}`,
    resourceVersion,
    generation: 1,
    observedAt,
    source: 'cluster',
    context: 'envtest',
    raw: {
      apiVersion,
      kind,
      metadata: { name, namespace: 'default', uid: `uid-${name}`, resourceVersion },
      ...(kind === 'ConfigMap' ? { data: { phase: resourceVersion } } : {}),
    },
  }
}

function snapshot(resources: ObservedResource[], resourceVersions: Record<string, string> = { 'v1/configmaps': '10' }): ClusterSnapshot {
  return {
    jobId: 'snapshot-job',
    status: 'complete',
    resources,
    warnings: [{ code: 'PARTIAL_DISCOVERY', message: 'safe fixture warning' }],
    provenance: {
      context: 'envtest',
      serverVersion: 'v1.37.0',
      observedAt,
      collectionStartedAt: '2026-12-06T11:59:58Z',
      collectionCompletedAt: '2026-12-06T11:59:59Z',
      resourceVersions,
    },
  }
}

function resourceEvent(
  type: ClusterWatchResourceEvent['type'],
  value: ObservedResource,
  eventObservedAt = '2026-12-06T12:01:00Z',
): ClusterWatchResourceEvent {
  return {
    jobId: 'watch-job',
    type,
    observedAt: eventObservedAt,
    gvr: value.kind === 'Deployment' ? 'apps/v1/deployments' : 'v1/configmaps',
    resourceVersion: value.resourceVersion,
    resource: value,
  }
}

function relistEvent(
  resources: ObservedResource[],
  chunk: number,
  complete: boolean,
  resourceVersion = '20',
  gvr = 'v1/configmaps',
): ClusterWatchRelistEvent {
  return {
    jobId: 'watch-job',
    type: 'RELIST',
    observedAt: `2026-12-06T12:0${chunk}:00Z`,
    gvr,
    resourceVersion,
    chunk,
    complete,
    resources,
  }
}

describe('cluster watch state', () => {
  it('upserts ADDED and MODIFIED resources, removes DELETED resources, and preserves snapshot metadata', () => {
    const original = resource('settings')
    const modified = { ...resource('settings', '11'), observedAt: '2026-12-06T12:01:00Z' }
    const initial = snapshot([original, resource('keep')])

    const addedState = applyClusterWatchEvent(createClusterWatchState(initial), resourceEvent('ADDED', resource('new', '11')))
    expect(addedState.snapshot.resources.map((entry) => entry.id)).toEqual([
      original.id,
      'core/ConfigMap/default/keep',
      'core/ConfigMap/default/new',
    ])

    const modifiedState = applyClusterWatchEvent(addedState, resourceEvent('MODIFIED', modified))
    expect(modifiedState.snapshot.resources.filter((entry) => entry.id === original.id)).toEqual([modified])
    expect(modifiedState.snapshot.provenance.observedAt).toBe('2026-12-06T12:01:00Z')
    expect(modifiedState.snapshot.provenance.collectionStartedAt).toBe(initial.provenance.collectionStartedAt)
    expect(modifiedState.snapshot.provenance.collectionCompletedAt).toBe(initial.provenance.collectionCompletedAt)
    expect(modifiedState.snapshot.warnings).toBe(initial.warnings)

    const deletedState = applyClusterWatchEvent(modifiedState, resourceEvent('DELETED', modified))
    expect(deletedState.snapshot.resources.some((entry) => entry.id === original.id)).toBe(false)
    expect(deletedState.snapshot.resources.some((entry) => entry.id === 'core/ConfigMap/default/keep')).toBe(true)
  })

  it('keeps initial synthetic ADDED events at RV0 until BOOKMARK and never moves a GVR baseline backward', () => {
    let state = createClusterWatchState(snapshot([], { 'v1/configmaps': '0' }))
    state = applyClusterWatchEvent(state, resourceEvent('ADDED', resource('first', '100')))
    expect(state.snapshot.provenance.resourceVersions['v1/configmaps']).toBe('0')

    const bookmark = (resourceVersion: string): ClusterWatchEvent => ({
      jobId: 'watch-job', type: 'BOOKMARK', observedAt: '2026-12-06T12:02:00Z',
      gvr: 'v1/configmaps', resourceVersion,
    })
    state = applyClusterWatchEvent(state, bookmark('80'))
    expect(state.snapshot.provenance.resourceVersions['v1/configmaps']).toBe('80')
    state = applyClusterWatchEvent(state, resourceEvent('ADDED', resource('older', '70')))
    expect(state.snapshot.provenance.resourceVersions['v1/configmaps']).toBe('80')
    state = applyClusterWatchEvent(state, bookmark('100'))
    expect(state.snapshot.provenance.resourceVersions['v1/configmaps']).toBe('100')
    state = applyClusterWatchEvent(state, bookmark('99'))
    expect(state.snapshot.provenance.resourceVersions['v1/configmaps']).toBe('100')
    expect(state.snapshot.resources.map((entry) => entry.name).sort()).toEqual(['first', 'older'])
  })

  it('leaves observed resources and provenance untouched for RECONNECT and ERROR', () => {
    const state = createClusterWatchState(snapshot([resource('settings')]))
    const reconnect: ClusterWatchEvent = {
      jobId: 'watch-job', type: 'RECONNECT', observedAt: '2026-12-06T12:03:00Z',
      gvr: 'v1/configmaps', resourceVersion: '10', status: 'retrying after a closed connection',
    }
    const error: ClusterWatchEvent = {
      jobId: 'watch-job', type: 'ERROR', observedAt: '2026-12-06T12:04:00Z',
      error: { code: 'CLUSTER_REQUEST_FAILED', message: 'server text must not reach the UI', retryable: true },
    }
    expect(applyClusterWatchEvent(state, reconnect)).toBe(state)
    expect(applyClusterWatchEvent(state, error)).toBe(state)
    expect(state.snapshot.provenance.observedAt).toBe(observedAt)
  })

  it('buffers ordered RELIST chunks and atomically replaces only the completed GVR list', () => {
    const deployment = resource('web', '8', 'Deployment')
    const initial = snapshot(
      [resource('old-a'), resource('old-b'), deployment],
      { 'v1/configmaps': '10', 'apps/v1/deployments': '8' },
    )
    const initialState = createClusterWatchState(initial)

    const partial = applyClusterWatchEvent(initialState, relistEvent([resource('new-a', '19')], 1, false))
    expect(partial.snapshot).toBe(initial)
    expect(partial.snapshot.resources).toBe(initial.resources)
    expect(partial.snapshot.provenance.resourceVersions['v1/configmaps']).toBe('10')

    const complete = applyClusterWatchEvent(partial, relistEvent([resource('new-b', '20')], 2, true))
    expect(complete.snapshot.resources).toEqual([deployment, expect.objectContaining({ name: 'new-a' }), expect.objectContaining({ name: 'new-b' })])
    expect(complete.snapshot.provenance.resourceVersions).toEqual({
      'v1/configmaps': '20',
      'apps/v1/deployments': '8',
    })
    expect(complete.snapshot.provenance.observedAt).toBe('2026-12-06T12:02:00Z')
    expect(complete.snapshot.warnings).toBe(initial.warnings)
    expect(complete.relist).toBeUndefined()
  })

  it('applies an empty complete RELIST and discards a superseded partial sequence', () => {
    const initial = snapshot([resource('old-config'), resource('old-pod', '10', 'Pod')], {
      'v1/configmaps': '10',
      'v1/pods': '10',
    })
    let state = createClusterWatchState(initial)
    state = applyClusterWatchEvent(state, relistEvent([resource('ignored-config', '19')], 1, false, '19'))
    state = applyClusterWatchEvent(state, relistEvent([resource('new-pod', '20', 'Pod')], 1, false, '20', 'v1/pods'))
    state = applyClusterWatchEvent(state, relistEvent([], 2, true, '20', 'v1/pods'))
    expect(state.snapshot.resources.map((entry) => entry.name)).toEqual(['old-config', 'new-pod'])
    expect(state.snapshot.provenance.resourceVersions['v1/pods']).toBe('20')

    state = applyClusterWatchEvent(state, relistEvent([], 1, true, '21'))
    expect(state.snapshot.resources.map((entry) => entry.name)).toEqual(['new-pod'])
    expect(state.snapshot.provenance.resourceVersions['v1/configmaps']).toBe('21')
  })

  it.each(['ADDED', 'MODIFIED'] as const)('rejects the 501st distinct resource for %s without committing it', (type) => {
    const initial = createClusterWatchState(snapshot(Array.from({ length: 500 }, (_, index) => resource(`item-${index}`))))

    let error: unknown
    try {
      applyClusterWatchEvent(initial, resourceEvent(type, resource('new-item')))
    } catch (caught) {
      error = caught
    }
    expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
    expect(initial.snapshot.resources).toHaveLength(500)
  })

  it('rejects a completed RELIST that grows the aggregate snapshot beyond 500 resources', () => {
    const initial = createClusterWatchState(snapshot(Array.from({ length: 500 }, (_, index) => resource(`item-${index}`, '10', 'Pod'))))

    let error: unknown
    try {
      applyClusterWatchEvent(initial, relistEvent([resource('new-config')], 1, true))
    } catch (caught) {
      error = caught
    }
    expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
    expect(initial.snapshot.resources).toHaveLength(500)
  })
})
