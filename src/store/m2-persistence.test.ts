import { describe, expect, it } from 'vitest'
import { createWorkspaceStore, selectNotSavedSecretFiles } from './workspace'

const pod = 'apiVersion: v1\nkind: Pod\nmetadata:\n  name: shared\n'
const secret = 'apiVersion: v1\nkind: Secret\nmetadata:\n  name: credentials\nstringData:\n  password: private\n'

describe('M2 project variants and persistence state', () => {
  it('isolates identical resources and edits between variants', () => {
    const store = createWorkspaceStore(pod, 'pod.yaml')
    store.getState().createVariant('Experiment')
    store.getState().setSource(pod.replace('name: shared', 'name: experiment'))
    store.getState().analyzeNow()
    expect(store.getState().lastValidAnalysis?.valid).toBe(true)
    expect(store.getState().activeVariantId).not.toBe('base')

    store.getState().activateVariant('base')
    expect(store.getState().source).toBe(pod)
    expect(store.getState().activeFileId).toBeDefined()
    store.getState().activateVariant(store.getState().variants.find((variant) => variant.name === 'Experiment')!.id)
    expect(store.getState().source).toContain('name: experiment')
  })

  it('marks Secret files and the project not saved without opt-in, including after other files save', () => {
    const store = createWorkspaceStore(pod, 'pod.yaml')
    store.getState().addFile('secret.yaml', secret)
    store.getState().markSaved()

    expect(selectNotSavedSecretFiles(store.getState()).map((file) => file.name)).toEqual(['secret.yaml'])
    expect(store.getState().files.find((file) => file.name === 'pod.yaml')?.source).toBe(pod)
    expect(store.getState().secretPersistenceOptIn).toBe(false)
  })

  it('stores layout with its variant and restores it on variant switches', () => {
    const store = createWorkspaceStore(pod, 'pod.yaml')
    store.getState().saveLayout({ '/Pod/default/shared': { x: 123, y: 456 } })
    store.getState().createVariant('Experiment')
    store.getState().saveLayout({ '/Pod/default/shared': { x: 1, y: 2 } })
    store.getState().activateVariant('base')

    expect(store.getState().layout['/Pod/default/shared']).toEqual({ x: 123, y: 456 })
  })
})
