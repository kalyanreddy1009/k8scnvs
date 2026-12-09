// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { analyzeManifest } from '../core'
import { buildDiagramSvg } from './diagram'

const sentinel = 'diagram-secret-sentinel'

describe('standalone diagram SVG', () => {
  it('includes metadata, legend, full labels and exact edges without Secret values', () => {
    const analysis = analyzeManifest(`apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  replicas: 1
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
---
apiVersion: v1
kind: Secret
metadata:
  name: credentials
stringData:
  token: ${sentinel}
`)
    const positions = Object.fromEntries(analysis.graph.nodes.map((node, index) => [
      node.id, { x: index % 2 === 0 ? -120 : 240, y: index * 190 },
    ]))
    const diagram = buildDiagramSvg({
      title: 'Shop <&> security',
      subtitle: 'Base — Security relationships',
      stale: true,
      theme: 'light',
      graph: analysis.graph,
      positions,
    })

    expect(diagram.width).toBeGreaterThan(0)
    expect(diagram.height).toBeGreaterThan(0)
    expect(diagram.svg).toContain('Shop &lt;&amp;&gt; security')
    expect(diagram.svg).toContain('Last valid configuration')
    expect(diagram.svg).toContain('Declared')
    expect(diagram.svg).toContain('Expected')
    expect(diagram.svg).toContain('credentials')
    expect(diagram.svg).not.toContain(sentinel)
    expect(diagram.svg).not.toContain('stringData')
    expect(diagram.svg.match(/data-relationship-id=/g)).toHaveLength(analysis.graph.edges.length)

    const document = new DOMParser().parseFromString(diagram.svg, 'image/svg+xml')
    expect(document.querySelector('parsererror')).toBeNull()
    expect(document.querySelector('svg')?.getAttribute('viewBox')).toBe(`0 0 ${diagram.width} ${diagram.height}`)
  })

  it('rejects simulated graphs instead of exporting them as architecture', () => {
    const analysis = analyzeManifest(`apiVersion: v1
kind: Pod
metadata:
  name: app
`)
    const graph = {
      ...analysis.graph,
      nodes: analysis.graph.nodes.map((node) => ({ ...node, provenance: 'simulated' as const })),
    }
    expect(() => buildDiagramSvg({
      title: 'Simulation', subtitle: 'Test', stale: false, theme: 'dark', graph, positions: {},
    })).toThrow('Simulated graphs cannot be exported')
  })
})
