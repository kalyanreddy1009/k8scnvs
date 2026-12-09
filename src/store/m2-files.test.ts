// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { createWorkspaceStore } from './workspace'

const deployment = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: storefront
  namespace: boutique
spec:
  replicas: 1
  selector:
    matchLabels:
      app: storefront
  template:
    metadata:
      labels:
        app: storefront
    spec:
      containers:
        - name: app
          image: nginx:1.27
`

const service = `apiVersion: v1
kind: Service
metadata:
  name: storefront
  namespace: boutique
spec:
  selector:
    app: storefront
  ports:
    - port: 80
`

describe('M2 workspace files and tabs', () => {
  it('adds and activates versioned files, analyzes across them, and tracks dirty state per file', () => {
    const store = createWorkspaceStore(deployment, 'deployment.yaml')
    store.getState().addFile('service.yaml', service)
    store.getState().analyzeNow()

    let state = store.getState()
    expect(state.files.map((file) => file.name)).toEqual(['deployment.yaml', 'service.yaml'])
    expect(state.fileName).toBe('service.yaml')
    expect(state.source).toBe(service)
    expect(state.lastValidAnalysis?.graph.edges.filter((edge) => edge.type === 'selector')).toHaveLength(1)
    const serviceId = state.activeFileId
    const deploymentId = state.files.find((file) => file.name === 'deployment.yaml')?.id
    expect(deploymentId).toBeDefined()
    const revision = state.files.find((file) => file.id === serviceId)?.revision

    state.setSource(service.replace('port: 80', 'port: 8080'))
    state = store.getState()
    expect(state.dirty).toBe(true)
    expect(state.files.find((file) => file.id === serviceId)?.revision).toBe((revision ?? 0) + 1)

    state.activateFile(deploymentId!)
    expect(store.getState().source).toBe(deployment)
    expect(store.getState().dirty).toBe(true)
    store.getState().markSaved()
    expect(store.getState().dirty).toBe(true)
    expect(store.getState().files.find((file) => file.id === serviceId)?.source).toContain('port: 8080')
  })

  it('retains other current files when the active file becomes invalid', () => {
    const store = createWorkspaceStore(deployment, 'deployment.yaml')
    store.getState().addFile('service.yaml', service)
    store.getState().analyzeNow()
    store.getState().setSource('apiVersion: v1\nkind: Service\nmetadata: [')
    store.getState().analyzeNow()

    const analysis = store.getState().lastValidAnalysis
    expect(analysis?.graph.nodes.find((node) => node.kind === 'Deployment')?.stale).toBeUndefined()
    expect(analysis?.graph.nodes.find((node) => node.kind === 'Service')?.stale).toBe(true)
    expect(analysis?.graph.edges.filter((edge) => edge.type === 'selector')).toHaveLength(1)
  })

  it('imports a folder or archive as a new multi-file variant snapshot', () => {
    const store = createWorkspaceStore('invalid: [', 'old.yaml')
    store.getState().importFiles([
      { fileName: 'folder/deployment.yaml', source: deployment },
      { fileName: 'folder/service.yaml', source: service },
    ])

    expect(store.getState().currentAnalysis).toBeNull()
    expect(store.getState().lastValidAnalysis).toBeNull()
    expect(store.getState().files.map((file) => file.name)).toEqual([
      'folder/deployment.yaml', 'folder/service.yaml',
    ])
    store.getState().analyzeNow()
    expect(store.getState().lastValidAnalysis?.graph.edges.filter((edge) => edge.type === 'selector')).toHaveLength(1)
  })

  it('activates the source file when selecting one of its graph nodes', () => {
    const store = createWorkspaceStore(deployment, 'deployment.yaml')
    store.getState().addFile('service.yaml', service)
    store.getState().analyzeNow()
    store.getState().activateFile(store.getState().files[0]!.id)
    const serviceNode = store.getState().lastValidAnalysis?.graph.nodes.find((node) => node.kind === 'Service')

    store.getState().selectNode(serviceNode!.id)

    expect(store.getState().fileName).toBe('service.yaml')
    expect(store.getState().revealRequest.line).toBe(serviceNode?.source?.line)
  })
})
