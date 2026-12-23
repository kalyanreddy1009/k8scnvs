// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { createWorkspaceStore } from './workspace'

const configMap = (name: string) => `apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: ${name}\n`

function storeWithTwoFiles() {
  const store = createWorkspaceStore(configMap('first'), 'manifests/first.yaml')
  store.getState().addFile('manifests/second.yaml', configMap('second'))
  store.getState().analyzeNow()
  return store
}

const nodeNames = (store: ReturnType<typeof createWorkspaceStore>) =>
  store.getState().lastValidAnalysis?.graph.nodes.map((node) => node.name)

describe('removing a file', () => {
  it('drops the file and its resources, and opens a neighbouring file', () => {
    const store = storeWithTwoFiles()

    store.getState().removeFile(store.getState().activeFileId)

    const state = store.getState()
    expect(state.files.map((file) => file.name)).toEqual(['manifests/first.yaml'])
    expect(state.fileName).toBe('manifests/first.yaml')
    expect(state.source).toBe(configMap('first'))
    expect(state.variants[0]!.files).toEqual(state.files)
    expect(state.variants[0]!.activeFileId).toBe(state.activeFileId)
    expect(nodeNames(store)).toEqual(['first'])
  })

  it('updates the graph when a file that is not open is removed', () => {
    const store = storeWithTwoFiles()

    store.getState().removeFile(store.getState().files[0]!.id)

    expect(store.getState().fileName).toBe('manifests/second.yaml')
    expect(nodeNames(store)).toEqual(['second'])
  })

  it('clears a selected resource that came from the removed file', () => {
    const store = storeWithTwoFiles()
    const second = store.getState().lastValidAnalysis!.graph.nodes.find((node) => node.name === 'second')!
    store.getState().selectNode(second.id)

    store.getState().removeFile(store.getState().activeFileId)

    expect(store.getState().selectedNodeId).toBeNull()
  })

  it('keeps the last remaining file', () => {
    const store = createWorkspaceStore(configMap('only'), 'only.yaml')
    const revision = store.getState().workspaceRevision

    store.getState().removeFile(store.getState().activeFileId)

    expect(store.getState().files).toHaveLength(1)
    expect(store.getState().workspaceRevision).toBe(revision)
  })
})

describe('renaming a file', () => {
  it('renames the file everywhere and keeps its contents', () => {
    const store = storeWithTwoFiles()

    expect(store.getState().renameFile(store.getState().activeFileId, '  config/settings.yml ')).toBeNull()

    const state = store.getState()
    expect(state.fileName).toBe('config/settings.yml')
    expect(state.source).toBe(configMap('second'))
    expect(state.variants[0]!.files.map((file) => file.name)).toEqual(['manifests/first.yaml', 'config/settings.yml'])
    expect(state.lastValidAnalysis!.graph.nodes.find((node) => node.name === 'second')!.source?.file).toBe('config/settings.yml')
  })

  it.each([
    ['', 'Enter a file name.'],
    ['settings.txt', 'End the file name with .yaml or .yml.'],
    ['../settings.yaml', 'Use a simple path such as manifests/app.yaml.'],
    ['/settings.yaml', 'Use a simple path such as manifests/app.yaml.'],
    ['a\\settings.yaml', 'Use a simple path such as manifests/app.yaml.'],
    [`${'a'.repeat(300)}.yaml`, 'Use a file name of 200 characters or fewer.'],
    ['MANIFESTS/first.yaml', 'Another file already has that name.'],
  ])('rejects %j without changing anything', (name, message) => {
    const store = storeWithTwoFiles()
    const before = store.getState().files

    expect(store.getState().renameFile(store.getState().activeFileId, name)).toBe(message)
    expect(store.getState().files).toBe(before)
  })
})
