// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { createWorkspaceStore } from './workspace'

const initial = `apiVersion: v1
kind: Pod
metadata:
  name: original
spec:
  containers: []
`

function deployment(replicas: number, image: string) {
  return `apiVersion: apps/v1
kind: Deployment
metadata:
  name: rendered
  namespace: test
spec:
  replicas: ${replicas}
  selector:
    matchLabels:
      app: rendered
  template:
    metadata:
      labels:
        app: rendered
    spec:
      containers:
        - name: app
          image: ${image}
`
}

describe('rendered workspace variants', () => {
  it('commits successful output separately without changing the original variant', () => {
    const store = createWorkspaceStore(initial, 'original.yaml')
    const originalSource = store.getState().source
    const id = store.getState().commitRenderedFiles({
      name: 'Helm: production',
      files: [{ fileName: 'rendered/deployment.yaml', source: deployment(2, 'nginx:1.27') }],
    })

    expect(id).not.toBeNull()
    expect(store.getState().activeVariantId).toBe(id)
    expect(store.getState().variants).toHaveLength(2)
    expect(store.getState().variants.find((variant) => variant.id === 'base')?.files[0]?.source).toBe(originalSource)
    expect(store.getState().currentAnalysis?.resources[0]?.name).toBe('rendered')
    expect(store.getState().source).toContain('replicas: 2')
  })

  it('rejects empty or invalid output without replacing any current state', () => {
    for (const source of ['', 'apiVersion: v1\nkind: Pod\nmetadata: [invalid']) {
      const store = createWorkspaceStore(initial, 'original.yaml')
      const before = store.getState()
      const id = store.getState().commitRenderedFiles({
        name: 'Invalid render',
        files: [{ fileName: 'rendered/invalid.yaml', source }],
      })
      expect(id).toBeNull()
      expect(store.getState().variants).toEqual(before.variants)
      expect(store.getState().source).toBe(before.source)
      expect(store.getState().currentAnalysis).toEqual(before.currentAnalysis)
    }
  })

  it('allows an intentional empty render to remove every resource', () => {
    const store = createWorkspaceStore(initial, 'original.yaml')
    const id = store.getState().commitRenderedFiles({
      name: 'Helm: disabled',
      files: [{ fileName: 'rendered/deployment.yaml', source: deployment(2, 'nginx:1.27') }],
    })!

    const nextId = store.getState().commitRenderedFiles({
      variantId: id,
      name: 'Helm: disabled',
      allowEmpty: true,
      files: [{ fileName: 'rendered/empty.yaml', source: '# Intentionally empty render\n' }],
    })

    expect(nextId).toBe(id)
    expect(store.getState().currentAnalysis?.resources).toEqual([])
    expect(store.getState().currentAnalysis?.graph.nodes).toEqual([])
    expect(store.getState().changeSummary?.removedNodeIds.length).toBeGreaterThan(0)
  })

  it('rerenders one variant with its layout and a real value-free diff', () => {
    const store = createWorkspaceStore(initial, 'original.yaml')
    const id = store.getState().commitRenderedFiles({
      name: 'Helm: production',
      files: [{ fileName: 'rendered/deployment.yaml', source: deployment(1, 'nginx:1.26') }],
    })!
    store.getState().saveLayout({ 'apps/Deployment/test/rendered': { x: 42, y: 84 } })
    const previous = store.getState().currentAnalysis

    const nextId = store.getState().commitRenderedFiles({
      variantId: id,
      name: 'Helm: production',
      files: [{ fileName: 'rendered/deployment.yaml', source: deployment(3, 'nginx:1.27') }],
    })

    expect(nextId).toBe(id)
    expect(store.getState().variants).toHaveLength(2)
    expect(store.getState().currentAnalysis).not.toBe(previous)
    expect(store.getState().layout['apps/Deployment/test/rendered']).toEqual({ x: 42, y: 84 })
    expect(store.getState().changeSummary?.headline).toContain('scaled from 1 to 3')
    expect(store.getState().changeSummary?.details.join('\n')).toContain('spec.template.spec.containers[0].image')
    expect(store.getState().changeSummary?.details.join('\n')).not.toContain('nginx:1.27')

    store.getState().activateVariant(id)
    store.getState().analyzeNow()
    expect(store.getState().changeSummary?.headline).toContain('scaled from 1 to 3')

    store.getState().setSource(deployment(4, 'nginx:1.29'))
    store.getState().analyzeNow()
    expect(store.getState().changeSummary?.headline).toContain('scaled from 3 to 4')
  })
})
