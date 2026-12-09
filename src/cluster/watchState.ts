// SPDX-License-Identifier: AGPL-3.0-only
import { clusterResourceGvr, ClusterError, MAX_RESOURCES } from './client'
import type { ClusterSnapshot, ClusterWatchEvent, ObservedResource } from './types'

interface RelistState {
  gvr: string
  resourceVersion: string
  nextChunk: number
  resources: ObservedResource[]
}

export interface ClusterWatchState {
  snapshot: ClusterSnapshot
  relist?: RelistState
}

export function createClusterWatchState(snapshot: ClusterSnapshot): ClusterWatchState {
  return { snapshot }
}

function compareResourceVersions(left: string, right: string): number {
  if (left.length !== right.length) return left.length - right.length
  return left === right ? 0 : left > right ? 1 : -1
}

function advanceResourceVersion(snapshot: ClusterSnapshot, gvr: string, candidate: string): ClusterSnapshot {
  const current = snapshot.provenance.resourceVersions[gvr] ?? '0'
  if (current !== '0' && compareResourceVersions(candidate, current) <= 0) return snapshot
  return {
    ...snapshot,
    provenance: {
      ...snapshot.provenance,
      resourceVersions: { ...snapshot.provenance.resourceVersions, [gvr]: candidate },
    },
  }
}

function assertAggregateResourceLimit(resources: ObservedResource[]): void {
  if (resources.length > MAX_RESOURCES) {
    throw new ClusterError('CLUSTER_INVALID_RESPONSE', 'The watch event exceeds the observed resource limit.', false)
  }
}

export function applyClusterWatchEvent(state: ClusterWatchState, event: ClusterWatchEvent): ClusterWatchState {
  switch (event.type) {
    case 'ADDED':
    case 'MODIFIED':
    case 'DELETED': {
      const resources = state.snapshot.resources.filter((resource) => resource.id !== event.resource.id)
      if (event.type !== 'DELETED') resources.push(event.resource)
      assertAggregateResourceLimit(resources)
      let snapshot: ClusterSnapshot = {
        ...state.snapshot,
        resources,
        provenance: { ...state.snapshot.provenance, observedAt: event.observedAt },
      }
      const current = snapshot.provenance.resourceVersions[event.gvr] ?? '0'
      if (event.type !== 'ADDED' || current !== '0') {
        snapshot = advanceResourceVersion(snapshot, event.gvr, event.resourceVersion)
      }
      return { snapshot }
    }
    case 'BOOKMARK': {
      const snapshot = advanceResourceVersion(state.snapshot, event.gvr, event.resourceVersion)
      return snapshot === state.snapshot ? state : { snapshot }
    }
    case 'RELIST': {
      const previous = state.relist
      const matching = previous && previous.gvr === event.gvr &&
        previous.resourceVersion === event.resourceVersion && previous.nextChunk === event.chunk
        ? previous
        : undefined
      if (event.chunk !== 1 && !matching) return state
      const resources = [...(matching?.resources ?? []), ...event.resources]
      if (!event.complete) {
        return {
          snapshot: state.snapshot,
          relist: {
            gvr: event.gvr,
            resourceVersion: event.resourceVersion,
            nextChunk: event.chunk + 1,
            resources,
          },
        }
      }
      const nextResources = [
        ...state.snapshot.resources.filter((resource) => clusterResourceGvr(resource) !== event.gvr),
        ...resources,
      ]
      assertAggregateResourceLimit(nextResources)
      let snapshot: ClusterSnapshot = {
        ...state.snapshot,
        resources: nextResources,
        provenance: { ...state.snapshot.provenance, observedAt: event.observedAt },
      }
      snapshot = advanceResourceVersion(snapshot, event.gvr, event.resourceVersion)
      return { snapshot }
    }
    case 'RECONNECT':
    case 'ERROR':
      return state
  }
}
