// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import type { Diagnostic, ResourceCategory, ResourceGraph, ResourceNode } from '../core'
import { projectMap } from './projectMap'

function node(overrides: Partial<ResourceNode> & { id: string; file?: string; namespace?: string }): ResourceNode {
  const { file, ...rest } = overrides
  return {
    kind: 'Deployment',
    name: overrides.id,
    namespace: 'default',
    scope: 'namespaced',
    category: 'workload' as ResourceCategory,
    provenance: 'declared',
    labels: {},
    containers: [],
    synthetic: false,
    source: file === undefined ? undefined : { file, document: 0, line: 1, column: 1 },
    ...rest,
  }
}

function graph(nodes: ResourceNode[], diagnostics: Diagnostic[] = []): ResourceGraph {
  return { nodes, edges: [], diagnostics }
}

describe('projectMap', () => {
  it('groups places by the folder left after the folders every file shares', () => {
    const result = projectMap(graph([
      node({ id: 'a', namespace: 'shop', file: 'k8s/clusters/c1/shop/app.yaml' }),
      node({ id: 'b', namespace: 'ops', file: 'k8s/clusters/c2/ops/app.yaml' }),
    ]))

    expect(result.map((folder) => folder.name)).toEqual(['c1', 'c2'])
    expect(result[0]!.places.map((place) => place.namespace)).toEqual(['shop'])
    expect(result[1]!.places.map((place) => place.namespace)).toEqual(['ops'])
  })

  it('sorts folders and places by natural order with cluster-wide first', () => {
    const result = projectMap(graph([
      node({ id: 'a', namespace: 'n10', file: 'c10/x.yaml' }),
      node({ id: 'b', namespace: 'n2', file: 'c2/x.yaml' }),
      node({ id: 'c', namespace: '', kind: 'Namespace', scope: 'cluster', category: 'infrastructure', file: 'c2/y.yaml' }),
      node({ id: 'd', namespace: 'n1', file: 'c2/x.yaml' }),
    ]))

    expect(result.map((folder) => folder.name)).toEqual(['c2', 'c10'])
    expect(result[0]!.places.map((place) => place.namespace)).toEqual(['', 'n1', 'n2'])
    expect(result[1]!.places.map((place) => place.namespace)).toEqual(['n10'])
  })

  it('puts a place in the folder that holds most of its declared resources, ties by name', () => {
    const result = projectMap(graph([
      node({ id: 'a', namespace: 'shop', file: 'z/app.yaml' }),
      node({ id: 'b', namespace: 'shop', file: 'a/app.yaml' }),
      node({ id: 'c', namespace: 'shop', file: 'z/db.yaml' }),
      node({ id: 'd', namespace: 'ops', file: 'a/app.yaml' }),
      node({ id: 'e', namespace: 'ops', file: 'z/app.yaml' }),
    ]))

    expect(result.map((folder) => folder.name)).toEqual(['a', 'z'])
    expect(result[0]!.places.map((place) => place.namespace)).toEqual(['ops'])
    expect(result[1]!.places.map((place) => place.namespace)).toEqual(['shop'])
  })

  it('returns one folder named empty when every place ends up in the same folder', () => {
    const result = projectMap(graph([
      node({ id: 'a', namespace: 'shop', file: 'proj/clusters/c1/app.yaml' }),
      node({ id: 'b', namespace: 'ops', file: 'proj/clusters/c1/ops.yaml' }),
    ]))

    expect(result).toHaveLength(1)
    expect(result[0]!.name).toBe('')
    expect(result[0]!.places.map((place) => place.namespace)).toEqual(['ops', 'shop'])
  })

  it('counts declared resources, Pods, and PodGroup members, and leaves out unresolved references', () => {
    const result = projectMap(graph([
      node({ id: 'deploy', namespace: 'shop', kind: 'Deployment', file: 'a.yaml' }),
      node({ id: 'pod', namespace: 'shop', kind: 'Pod', category: 'workload', provenance: 'expected' }),
      node({ id: 'group', namespace: 'shop', kind: 'PodGroup', category: 'workload', provenance: 'observed', memberCount: 7 }),
      node({ id: 'rs', namespace: 'shop', kind: 'ReplicaSet', provenance: 'expected' }),
      node({ id: 'missing', namespace: 'shop', kind: 'Service', category: 'network', missing: { kind: 'Service', name: 'gone' } }),
    ]))

    const place = result[0]!.places[0]!
    expect(place).toMatchObject({ namespace: 'shop', resources: 1, pods: 8 })
    expect(place.categories).toEqual([{ category: 'workload', count: 1 }])
  })

  it('orders categories by count, then by the fixed category order, and omits zero counts', () => {
    const result = projectMap(graph([
      node({ id: 'a', namespace: 'shop', category: 'storage' }),
      node({ id: 'b', namespace: 'shop', category: 'network' }),
      node({ id: 'c', namespace: 'shop', category: 'workload' }),
      node({ id: 'd', namespace: 'shop', category: 'workload' }),
    ]))

    expect(result[0]!.places[0]!.categories).toEqual([
      { category: 'workload', count: 2 },
      { category: 'network', count: 1 },
      { category: 'storage', count: 1 },
    ])
  })

  it('counts errors and warnings by node id and by resourceId, each diagnostic once', () => {
    const result = projectMap(graph(
      [
        node({ id: 'shop/deploy', resourceId: 'apps/Deployment/shop/deploy', namespace: 'shop' }),
        node({ id: 'ops/svc', namespace: 'ops', kind: 'Service', category: 'network' }),
      ],
      [
        { id: 'd1', severity: 'error', message: 'a', resourceId: 'shop/deploy' },
        { id: 'd2', severity: 'warning', message: 'b', resourceId: 'apps/Deployment/shop/deploy' },
        { id: 'd3', severity: 'error', message: 'c', resourceId: 'ops/svc' },
        { id: 'd4', severity: 'info', message: 'd', resourceId: 'ops/svc' },
        { id: 'd5', severity: 'error', message: 'e' },
      ],
    ))

    const shop = result.flatMap((folder) => folder.places).find((place) => place.namespace === 'shop')!
    const ops = result.flatMap((folder) => folder.places).find((place) => place.namespace === 'ops')!
    expect(shop).toMatchObject({ errors: 1, warnings: 1 })
    expect(ops).toMatchObject({ errors: 1, warnings: 0 })
  })

  it('returns no folders for an empty graph', () => {
    expect(projectMap(graph([]))).toEqual([])
  })

  it('maps 5,000 nodes in under 250 ms', () => {
    const nodes = Array.from({ length: 5000 }, (_, index) => node({
      id: `r${index}`,
      namespace: `ns${index % 40}`,
      file: `clusters/c${index % 8}/ns${index % 40}/file${index}.yaml`,
    }))
    const started = performance.now()
    const result = projectMap(graph(nodes))
    expect(performance.now() - started).toBeLessThan(250)
    expect(result.flatMap((folder) => folder.places)).toHaveLength(40)
  })
})
