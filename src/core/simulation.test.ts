// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { analyzeManifest, isCurrentAnalysis, simulateScenario } from './index'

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
        - name: app
          image: nginx:1.27
---
apiVersion: v1
kind: Service
metadata:
  name: web
spec:
  selector:
    app: web
`

describe('simulation dispatcher', () => {
  it('dispatches every section 12 scenario without changing the analysis', () => {
    const analysis = analyzeManifest(source)
    const before = JSON.stringify(analysis)
    const pod = analysis.graph.nodes.find((node) => node.kind === 'Pod')!
    const inputs = [
      { scenario: 'scaling', resourceId: 'apps/Deployment/default/web', replicas: 5 },
      { scenario: 'pod-failure', resourceId: pod.id },
      { scenario: 'scheduling' },
      { scenario: 'networking' },
      { scenario: 'storage' },
      { scenario: 'configuration-errors' },
    ] as const

    for (const input of inputs) {
      const result = simulateScenario(analysis, input)
      expect(result.scenario).toBe(input.scenario)
      expect(result.label).toBe('Simulated')
      expect(result.steps.length).toBeGreaterThan(0)
      expect(result.graph.nodes.every((node) => node.provenance === 'simulated')).toBe(true)
      expect(result.graph.edges.every((edge) => edge.type !== 'observed')).toBe(true)
    }
    expect(JSON.stringify(analysis)).toBe(before)
  })

  it('accepts only valid non-stale analysis for lab execution', () => {
    const valid = analyzeManifest(source)
    expect(isCurrentAnalysis(valid)).toBe(true)
    expect(isCurrentAnalysis(null)).toBe(false)
    expect(isCurrentAnalysis(analyzeManifest('kind: Pod\nmetadata: [broken'))).toBe(false)
    expect(isCurrentAnalysis({
      ...valid,
      graph: { ...valid.graph, nodes: valid.graph.nodes.map((node) => ({ ...node, stale: true })) },
    })).toBe(false)
    expect(isCurrentAnalysis({ ...valid, resources: valid.resources.map((resource) => ({ ...resource, stale: true })) })).toBe(false)
    expect(isCurrentAnalysis({ ...valid, graph: { ...valid.graph, edges: valid.graph.edges.map((edge) => ({ ...edge, stale: true })) } })).toBe(false)
  })
})
