// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vitest'
import { createWorkspaceStore } from './workspace'

describe('M2 workspace schema state', () => {
  it('adds located schema errors without changing core analysis', async () => {
    const source = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  replicas: "two"
`
    const store = createWorkspaceStore(source, 'deployment.yaml', { schema: true })
    const coreValid = store.getState().currentAnalysis?.valid
    store.getState().analyzeNow()

    await vi.waitFor(() => {
      expect(store.getState().schemaDiagnostics.some((diagnostic) => diagnostic.path === 'spec.replicas')).toBe(true)
    }, { timeout: 10000 })
    expect(store.getState().currentAnalysis?.valid).toBe(coreValid)
    expect(store.getState().schemaStatus).toBe('ready')
  })

  it('clears prior schema diagnostics immediately on import and allows unknown resources', async () => {
    const store = createWorkspaceStore('apiVersion: v1\nkind: Pod\nmetadata:\n  name: web\nspec:\n  containers: wrong\n', 'pod.yaml', { schema: true })
    store.getState().analyzeNow()
    await vi.waitFor(() => expect(store.getState().schemaDiagnostics.length).toBeGreaterThan(0), { timeout: 10000 })

    store.getState().importSource('widget.yaml', 'apiVersion: example.com/v1\nkind: Widget\nmetadata:\n  name: custom\n')
    expect(store.getState().schemaDiagnostics).toEqual([])
    store.getState().analyzeNow()
    await vi.waitFor(() => expect(store.getState().schemaDiagnostics[0]?.message).toContain('schema unavailable'), { timeout: 10000 })
    expect(store.getState().schemaDiagnostics[0]?.severity).toBe('info')
    expect(store.getState().currentAnalysis?.valid).toBe(true)
  })
})
