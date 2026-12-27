// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { stringify } from 'yaml'
import { analyzeManifestSet } from '../index'
import { statefulSetExpansion } from './expansion'

function statefulSetSource(replicas = 100, claimCount = 6) {
  return stringify({
    apiVersion: 'apps/v1',
    kind: 'StatefulSet',
    metadata: { name: 'db' },
    spec: {
      replicas,
      serviceName: 'db',
      selector: { matchLabels: { app: 'db' } },
      volumeClaimTemplates: Array.from({ length: claimCount }, (_, index) => ({
        metadata: { name: `data-${index}` },
        spec: { accessModes: ['ReadWriteOnce'], resources: { requests: { storage: '1Gi' } } },
      })),
      template: { metadata: { labels: { app: 'db' } }, spec: { containers: [] } },
    },
  })
}

function statefulSet(replicas = 100, claimCount = 6) {
  return analyzeManifestSet([{ fileName: 'statefulset.yaml', source: statefulSetSource(replicas, claimCount) }]).resources[0]!
}

describe('StatefulSet expansion budgets', () => {
  it('stops Pod and claim allocation at the remaining expansion budget', () => {
    const resource = statefulSet()
    const expansion = statefulSetExpansion(resource, 100, 150)

    expect(expansion.nodes).toHaveLength(150)
    expect(expansion.edges).toHaveLength(150)
    expect(expansion.nodes.filter((node) => node.kind === 'PersistentVolumeClaim')).toHaveLength(50)
    expect(expansion.truncated).toBe(true)
    const ids = new Set([resource.id, ...expansion.nodes.map((node) => node.id)])
    expect(expansion.edges.filter((edge) => !ids.has(edge.source) || !ids.has(edge.target))).toEqual([])
  })

  it('preserves the whole-graph cap, warning, and endpoint filtering', () => {
    const result = analyzeManifestSet([{ fileName: 'statefulset.yaml', source: statefulSetSource(500, 12) }])
    const expectedCount = result.graph.nodes.reduce((count, node) => count + (node.provenance === 'expected' ? node.members?.length ?? 1 : 0), 0)
    const ids = new Set(result.graph.nodes.map((node) => node.id))

    expect(expectedCount).toBeLessThanOrEqual(5000)
    expect(result.diagnostics.some((diagnostic) => diagnostic.message.includes('global expected-node cap'))).toBe(true)
    expect(result.graph.edges.filter((edge) => !ids.has(edge.source) || !ids.has(edge.target))).toEqual([])
  })

  it('preserves the per-500-Pod truncation diagnostic independently of the global budget', () => {
    const expansion = statefulSetExpansion(statefulSet(501, 0), 501, 1000)

    expect(expansion.nodes).toHaveLength(500)
    expect(expansion.truncated).toBe(false)
    expect(expansion.diagnostics?.some((diagnostic) =>
      diagnostic.message.includes('declares 501 replicas; rendering 500 expected Pods'),
    )).toBe(true)
  })

  it('returns no expected resources when the budget is already exhausted', () => {
    const expansion = statefulSetExpansion(statefulSet(), 100, 0)

    expect(expansion.nodes).toEqual([])
    expect(expansion.edges).toEqual([])
    expect(expansion.truncated).toBe(true)
  })
})
