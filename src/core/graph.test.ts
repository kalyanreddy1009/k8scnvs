// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { analyzeManifest } from './index'

function deployment(name: string, replicas: number): string {
  return `apiVersion: apps/v1
kind: Deployment
metadata:
  name: ${name}
  namespace: shop
spec:
  replicas: ${replicas}
  selector:
    matchLabels:
      app: ${name}
  template:
    metadata:
      labels:
        app: ${name}
    spec:
      containers:
        - name: web
          image: example/web:v1
`
}

function countExpected(nodes: ReturnType<typeof analyzeManifest>['graph']['nodes']): number {
  return nodes.reduce((count, node) => count + (node.provenance === 'expected' ? node.members?.length ?? 1 : 0), 0)
}

describe('global expected-node cap and Pod groups', () => {
  it('collapses a large replica set into one ordered expandable group', () => {
    const result = analyzeManifest(deployment('web', 25))
    const group = result.graph.nodes.find((node) => node.kind === 'PodGroup')

    expect(group).toBeDefined()
    expect(group?.name).toContain('25')
    expect(group?.memberCount).toBe(25)
    expect(group?.members?.map((pod) => pod.name)).toEqual(
      Array.from({ length: 25 }, (_, index) => `web · expected Pod ${index + 1}`),
    )
    expect(result.graph.nodes.filter((node) => node.kind === 'Pod')).toHaveLength(0)
    expect(result.graph.edges.some((edge) => edge.target === group?.id)).toBe(true)
  })

  it('caps expected nodes across all workloads, including group members', () => {
    const result = analyzeManifest(
      Array.from({ length: 11 }, (_, index) => deployment(`web-${index + 1}`, 500)).join('\n---\n'),
    )

    expect(countExpected(result.graph.nodes)).toBeLessThanOrEqual(5000)
    expect(result.diagnostics.some((diagnostic) => diagnostic.message.includes('global expected-node cap'))).toBe(true)
    expect(result.graph.nodes.some((node) => node.kind === 'PodGroup')).toBe(true)
  })
})

function daemonSetDocs(nodeCount: number): string {
  const nodes = Array.from({ length: nodeCount }, (_, index) => `apiVersion: v1
kind: Node
metadata:
  name: node-${index + 1}
`)
  const daemonSet = `apiVersion: apps/v1
kind: DaemonSet
metadata:
  name: agent
  namespace: kube-system
spec:
  selector:
    matchLabels:
      app: agent
  template:
    metadata:
      labels:
        app: agent
    spec:
      containers:
        - name: agent
          image: example/agent:v1
`
  return [...nodes, daemonSet].join('---\n')
}

describe('DaemonSet expected Pods', () => {
  it('draws at most the expected-Pod cap and reports the omitted Pods once', () => {
    const result = analyzeManifest(daemonSetDocs(600))

    expect(countExpected(result.graph.nodes)).toBe(500)
    expect(result.diagnostics.filter((diagnostic) => diagnostic.message.includes('is expected on 600 declared Nodes'))).toHaveLength(1)
  })
})
