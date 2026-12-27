// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import type { ResourceGraph, ResourceNode, ResourceRelationship } from '../core'
import { MAP_THRESHOLD, graphOfPlace, hasProjectMap, layoutOfPlace, withPlaceLayout } from './diagramScope'

function node(id: string, namespace: string): ResourceNode {
  return {
    id,
    kind: 'Service',
    name: id,
    namespace,
    scope: 'namespaced',
    category: 'network',
    provenance: 'declared',
    labels: {},
    containers: [],
    synthetic: false,
  }
}

function link(id: string, source: string, target: string): ResourceRelationship {
  return { id, source, target, type: 'explicit', label: 'selects', explanation: '' }
}

function graphWith(nodes: ResourceNode[], edges: ResourceRelationship[] = []): ResourceGraph {
  return { nodes, edges, diagnostics: [{ id: 'd', severity: 'warning', message: 'm', resourceId: 'a' }] }
}

function bigGraph(namespaces: number, perNamespace: number): ResourceGraph {
  const nodes = Array.from({ length: namespaces * perNamespace }, (_, index) => node(`r${index}`, `ns${index % namespaces}`))
  return graphWith(nodes)
}

describe('hasProjectMap', () => {
  it('needs more nodes than the threshold', () => {
    expect(hasProjectMap(bigGraph(4, Math.floor(MAP_THRESHOLD / 4)))).toBe(false)
    expect(hasProjectMap(bigGraph(4, Math.floor(MAP_THRESHOLD / 4) + 1))).toBe(true)
  })

  it('needs at least two namespaces, with the cluster-wide place counting as one', () => {
    const oneNamespace = graphWith(Array.from({ length: MAP_THRESHOLD + 1 }, (_, index) => node(`r${index}`, 'shop')))
    const clusterAndOne = graphWith(Array.from({ length: MAP_THRESHOLD + 1 }, (_, index) => node(`r${index}`, index === 0 ? '' : 'shop')))
    expect(hasProjectMap(oneNamespace)).toBe(false)
    expect(hasProjectMap(clusterAndOne)).toBe(true)
  })
})

describe('graphOfPlace', () => {
  const graph = graphWith(
    [node('a', 'shop'), node('b', 'shop'), node('c', 'ops'), node('d', 'other')],
    [link('e1', 'a', 'c'), link('e2', 'd', 'd2'), link('e3', 'b', 'a')],
  )

  it('keeps the namespace nodes and their direct neighbours, in project order', () => {
    const shown = graphOfPlace(graph, 'shop')
    expect(shown.nodes.map((candidate) => candidate.id)).toEqual(['a', 'b', 'c'])
  })

  it('keeps only links with an end in the namespace, and leaves diagnostics unchanged', () => {
    const shown = graphOfPlace(graph, 'shop')
    expect(shown.edges.map((edge) => edge.id)).toEqual(['e1', 'e3'])
    expect(shown.diagnostics).toBe(graph.diagnostics)
  })

  it('does not change the input graph', () => {
    const before = JSON.stringify(graph)
    graphOfPlace(graph, 'shop')
    expect(JSON.stringify(graph)).toBe(before)
  })
})

describe('place layouts', () => {
  const layout = {
    a: { x: 1, y: 1 },
    'place:shop/a': { x: 10, y: 10 },
    'place:shop/b': { x: 11, y: 11 },
    'place:ops/a': { x: 20, y: 20 },
  }

  it('returns only this place entries with the prefix stripped', () => {
    expect(layoutOfPlace(layout, 'shop')).toEqual({ a: { x: 10, y: 10 }, b: { x: 11, y: 11 } })
  })

  it('does not take the entries of a namespace whose name starts the same way', () => {
    expect(layoutOfPlace({ 'place:shopping/x': { x: 1, y: 1 } }, 'shop')).toEqual({})
  })

  it('replaces only this place entries, and keeps the project and other places', () => {
    const before = JSON.stringify(layout)
    const next = withPlaceLayout(layout, 'shop', { a: { x: 99, y: 99 } })
    expect(next).toEqual({
      a: { x: 1, y: 1 },
      'place:ops/a': { x: 20, y: 20 },
      'place:shop/a': { x: 99, y: 99 },
    })
    expect(JSON.stringify(layout)).toBe(before)
    expect(next).not.toBe(layout)
  })

  it('does not touch another place when one place is laid out', () => {
    const next = withPlaceLayout(layout, 'ops', {})
    expect(layoutOfPlace(next, 'shop')).toEqual({ a: { x: 10, y: 10 }, b: { x: 11, y: 11 } })
    expect(next).not.toHaveProperty('place:ops/a')
  })
})
