// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { analyzeManifest, simulateScenario } from '../core'
import type { ResourceGraph } from '../core'
import { compareGraphs } from './compareGraphs'

const source = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  replicas: 2
  selector:
    matchLabels:
      app: web
  template:
    metadata:
      labels:
        app: web
    spec:
      containers:
        - name: web
          image: nginx:1.27
---
apiVersion: v1
kind: Service
metadata:
  name: web
spec:
  selector:
    app: web
  ports:
    - port: 80
`

const analysis = analyzeManifest(source)
const deployment = analysis.resources.find((resource) => resource.kind === 'Deployment')!
const scaled = (replicas: number) =>
  simulateScenario(analysis, { scenario: 'scaling', resourceId: deployment.id, replicas }).graph
const statuses = (graph: ResourceGraph) => compareGraphs(analysis.graph, graph).nodes

describe('compareGraphs', () => {
  it('reports everything unchanged when only provenance and raw YAML differ', () => {
    const result = compareGraphs(analysis.graph, scaled(2))

    expect(result.nodes.every((node) => node.status === 'unchanged')).toBe(true)
    expect(result.edges.every((edge) => edge.status === 'unchanged')).toBe(true)
    expect(result.nodes).toHaveLength(analysis.graph.nodes.length)
  })

  it('marks a workload with new replicas as modified and says what changed', () => {
    const node = statuses(scaled(4)).find(({ resource }) => resource.kind === 'Deployment')!

    expect(node.status).toBe('modified')
    expect(node.note).toBe('Replicas 2 → 4')
  })

  it('keeps removed nodes and relationships in the comparison', () => {
    const after: ResourceGraph = {
      ...analysis.graph,
      nodes: analysis.graph.nodes.filter((node) => node.kind !== 'Service'),
      edges: analysis.graph.edges.filter((edge) => edge.type !== 'selector'),
    }
    const result = compareGraphs(analysis.graph, after)

    expect(result.nodes.filter((node) => node.status === 'removed').map(({ resource }) => resource.kind)).toEqual(['Service'])
    expect(result.edges.some((edge) => edge.status === 'removed')).toBe(true)
  })

  it('marks nodes and relationships that only the simulation has as added', () => {
    const before: ResourceGraph = { ...analysis.graph, nodes: analysis.graph.nodes.filter((node) => node.kind !== 'Service'), edges: [] }
    const result = compareGraphs(before, analysis.graph)

    expect(result.nodes.find(({ resource }) => resource.kind === 'Service')?.status).toBe('added')
    expect(result.edges.every((edge) => edge.status === 'added')).toBe(true)
  })

  it('never reports observed state as removed', () => {
    const observed = { ...analysis.graph.nodes[0]!, id: 'observed/pod', provenance: 'observed' as const }
    const result = compareGraphs({ ...analysis.graph, nodes: [...analysis.graph.nodes, observed] }, scaled(2))

    expect(result.nodes.some(({ resource }) => resource.id === 'observed/pod')).toBe(false)
  })

  it('marks a Pod group as modified when a failed Pod is replaced', () => {
    const many = analyzeManifest(source.replace('replicas: 2', 'replicas: 12'))
    const group = many.graph.nodes.find((node) => node.kind === 'PodGroup')!
    const result = simulateScenario(many, { scenario: 'pod-failure', resourceId: group.members![0]!.id })
    const node = compareGraphs(many.graph, result.graph).nodes.find(({ resource }) => resource.id === group.id)!

    expect(node.status).toBe('modified')
    expect(node.note).toBe('Pods replaced')
  })
})
