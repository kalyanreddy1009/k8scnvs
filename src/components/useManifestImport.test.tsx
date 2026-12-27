// SPDX-License-Identifier: AGPL-3.0-only
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useWorkspaceStore } from '../store/workspace'
import { filesKey, looksLikeKubeconfig, useManifestImport } from './useManifestImport'
import type { TopBarNotice } from './useManifestImport'

const configMap = (name: string) => `apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: ${name}\n`
const yamlFile = (name: string, source: string) => {
  const file = new File([source], name, { type: 'application/yaml' })
  Object.defineProperty(file, 'text', { value: async () => source })
  return file
}
const kubeconfig = 'apiVersion: v1\nkind: Config\nclusters: []\nusers:\n- name: me\n  user:\n    token: fake-token\ncurrent-context: dev\n'

function setup() {
  const setNotice = vi.fn<(notice: TopBarNotice | null) => void>()
  const { result } = renderHook(() => useManifestImport(setNotice))
  return { hook: result, lastNotice: () => setNotice.mock.lastCall?.[0] }
}

describe('opening files', () => {
  beforeEach(() => {
    useWorkspaceStore.setState(useWorkspaceStore.getInitialState(), true)
  })

  it('offers undo that brings back every replaced file', async () => {
    useWorkspaceStore.getState().importFiles([
      { fileName: 'a.yaml', source: configMap('a') },
      { fileName: 'b.yaml', source: configMap('b') },
    ])
    useWorkspaceStore.getState().saveLayout({ kept: { x: 7, y: 9 } })
    const { hook, lastNotice } = setup()

    await act(() => hook.current.importYaml(yamlFile('new.yaml', configMap('new'))))

    expect(useWorkspaceStore.getState().files.map((file) => file.name)).toEqual(['new.yaml'])
    const undo = lastNotice()!.undo!
    expect(undo.importedKey).toBe(filesKey(useWorkspaceStore.getState()))

    act(() => useWorkspaceStore.getState().restoreFiles(undo.snapshot))

    const state = useWorkspaceStore.getState()
    expect(state.files.map((file) => file.name)).toEqual(['a.yaml', 'b.yaml'])
    expect(state.layout).toEqual({ kept: { x: 7, y: 9 } })
    expect(state.lastValidAnalysis?.graph.nodes.map((node) => node.name).sort()).toEqual(['a', 'b'])
  })

  it('withdraws undo once the imported file is edited', async () => {
    useWorkspaceStore.getState().importSource('a.yaml', configMap('a'))
    const { hook, lastNotice } = setup()
    await act(() => hook.current.importYaml(yamlFile('new.yaml', configMap('new'))))

    act(() => useWorkspaceStore.getState().setSource(configMap('edited')))

    expect(filesKey(useWorkspaceStore.getState())).not.toBe(lastNotice()!.undo!.importedKey)
  })

  it('stays quiet when only the untouched sample was replaced', async () => {
    const { hook, lastNotice } = setup()

    await act(() => hook.current.importYaml(yamlFile('new.yaml', configMap('new'))))

    expect(useWorkspaceStore.getState().fileName).toBe('new.yaml')
    expect(lastNotice()).toBeNull()
  })

  it('offers undo when the replaced file was commented out', async () => {
    useWorkspaceStore.getState().importSource('a.yaml', '# kind: ConfigMap\n# metadata: {}\n')
    const { hook, lastNotice } = setup()

    await act(() => hook.current.importYaml(yamlFile('new.yaml', configMap('new'))))

    expect(lastNotice()!.undo).toBeDefined()
  })

  it('analyzes a file identical to the open one', async () => {
    useWorkspaceStore.getState().importSource('a.yaml', configMap('a'))
    const { hook } = setup()

    await act(() => hook.current.importYaml(yamlFile('a.yaml', configMap('a'))))

    expect(useWorkspaceStore.getState().lastValidAnalysis?.graph.nodes).toHaveLength(1)
  })

  it('never restores files into another project', async () => {
    useWorkspaceStore.getState().importSource('a.yaml', configMap('a'))
    const { hook, lastNotice } = setup()
    await act(() => hook.current.importYaml(yamlFile('new.yaml', configMap('new'))))
    const { snapshot } = lastNotice()!.undo!
    act(() => useWorkspaceStore.setState({ projectId: 'another-project' }))

    act(() => useWorkspaceStore.getState().restoreFiles(snapshot))

    expect(useWorkspaceStore.getState().fileName).toBe('new.yaml')
  })

  describe('while a file is being read', () => {
    const importDuring = async (change: () => void) => {
      useWorkspaceStore.getState().importSource('a.yaml', configMap('a'))
      useWorkspaceStore.getState().markSaved()
      const { hook, lastNotice } = setup()
      const file = new File([], 'new.yaml', { type: 'application/yaml' })
      Object.defineProperty(file, 'text', { value: async () => { change(); return configMap('new') } })
      await act(() => hook.current.importYaml(file))
      return { fileName: useWorkspaceStore.getState().fileName, notice: lastNotice()?.text }
    }

    it.each([
      ['the diagram arranges itself', () => useWorkspaceStore.getState().saveLayout({ a: { x: 1, y: 2 } }, { automatic: true })],
      ['the view changes', () => useWorkspaceStore.getState().setViewMode('network')],
    ])('still imports when %s', async (_, change) => {
      expect((await importDuring(change)).fileName).toBe('new.yaml')
    })

    it('analyzes a file identical to one opened meanwhile', async () => {
      useWorkspaceStore.getState().importFiles([
        { fileName: 'a.yaml', source: configMap('a') },
        { fileName: 'b.yaml', source: configMap('b') },
      ])
      const { hook } = setup()
      const file = new File([], 'b.yaml', { type: 'application/yaml' })
      Object.defineProperty(file, 'text', { value: async () => {
        useWorkspaceStore.getState().activateFile(useWorkspaceStore.getState().files[1]!.id)
        return configMap('b')
      } })
      await act(() => hook.current.importYaml(file))
      expect(useWorkspaceStore.getState().currentAnalysis?.graph.nodes.map((node) => node.name)).toEqual(['b'])
    })

    it.each([
      ['an edit', () => useWorkspaceStore.getState().setSource(configMap('edited')), 'a.yaml'],
      ['a renamed file', () => { useWorkspaceStore.getState().renameFile(useWorkspaceStore.getState().activeFileId, 'b.yaml') }, 'b.yaml'],
      ['a resource moved by hand', () => useWorkspaceStore.getState().saveLayout({ a: { x: 1, y: 2 } }), 'a.yaml'],
    ])('cancels to protect %s', async (_, change, kept) => {
      const { fileName, notice } = await importDuring(change)
      expect(fileName).toBe(kept)
      expect(notice).toContain('Import cancelled')
    })
  })

  it('lets the page work between checks, and cancels when the workspace changed meanwhile', async () => {
    useWorkspaceStore.getState().importSource('a.yaml', configMap('a'))
    const { hook, lastNotice } = setup()
    let clock = 0
    const now = vi.spyOn(performance, 'now').mockImplementation(() => (clock += 1000))
    setTimeout(() => useWorkspaceStore.getState().setSource(configMap('edited')), 0)

    await act(() => hook.current.importYaml(yamlFile('new.yaml', configMap('new'))))
    now.mockRestore()

    expect(useWorkspaceStore.getState().source).toBe(configMap('edited'))
    expect(lastNotice()!.text).toContain('Import cancelled')
  })

  it('refuses a kubeconfig so its credentials are never saved', async () => {
    const before = useWorkspaceStore.getState().files
    const { hook, lastNotice } = setup()

    await act(() => hook.current.importYaml(yamlFile('config.yaml', kubeconfig)))

    expect(useWorkspaceStore.getState().files).toBe(before)
    expect(lastNotice()!.text).toContain('Cluster Explorer')
  })

  it.each([
    [[new File([''], 'notes.txt')], false, 'Drop .yaml or .yml files'],
    [[], true, 'Choose Import, then Folder'],
    [[new File([''], 'a.zip'), new File([''], 'b.zip')], false, 'single .zip'],
  ])('explains drops it cannot open', async (files, hasFolder, message) => {
    const { hook, lastNotice } = setup()

    await act(() => hook.current.importDropped(files, hasFolder))

    expect(lastNotice()!.text).toContain(message)
  })
})

describe('recognising a kubeconfig', () => {
  it.each([
    [kubeconfig, true],
    ['{"kind": "Config", "users": []}', true],
    ['kind: "Config" # local\nclusters: []\n', true],
    ['{"apiVersion":"v1","kind":"Config","users":[{"name":"me","user":{"token":"fake-token"}}]}', true],
    ['users:\n- name: me\n  user:\n    token: fake-token\n', true],
    ['clusters:\n- name: dev\n  cluster:\n    server: https://example.test\n', true],
    [`${configMap('a')}---\n${kubeconfig}`, true],
    [`${kubeconfig}broken: [`, true],
    ['apiVersion: skaffold/v4beta13\nkind: Config\nbuild: {}\n', false],
    ['kind: ConfigMap\nmetadata: {name: a}\ndata:\n  users: |\n    - name: me\n', false],
    [configMap('users'), false],
    ['kind: ConfigMap\nmetadata:\n  name: a\ndata:\n  clusters: "x"\n', false],
  ])('%#', (source, expected) => {
    expect(looksLikeKubeconfig(source)).toBe(expected)
  })
})
