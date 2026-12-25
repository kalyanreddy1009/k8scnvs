// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ProjectSummary } from '../persistence/projectRepository'
import { useWorkspaceStore } from '../store/workspace'
import { openExample } from './openExample'
import type { ExampleProject } from './types'

const example: ExampleProject = {
  id: 'shop-example',
  title: 'Shop',
  summary: 'A small shop.',
  teaches: ['services'],
  files: [
    { fileName: 'shop.yaml', source: 'apiVersion: v1\nkind: Service\nmetadata:\n  name: shop\n' },
    { fileName: 'extra.yaml', source: 'apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: extra\n' },
  ],
}

const initialState = useWorkspaceStore.getState()

afterEach(() => {
  useWorkspaceStore.setState(initialState, true)
  vi.restoreAllMocks()
})

function stubAnalysis() {
  // Analysis runs in a worker, which these tests do not need.
  useWorkspaceStore.setState({ analyzeNow: vi.fn() })
}

describe('openExample', () => {
  it('opens the example as a new project and imports its files', async () => {
    stubAnalysis()
    const before = useWorkspaceStore.getState().projectId

    const opened = await openExample(example)

    const state = useWorkspaceStore.getState()
    expect(opened).toBe('opened')
    expect(state.projectId).not.toBe(before)
    expect(state.projectName).toBe('Shop')
    expect(state.files.map((file) => file.name)).toEqual(['shop.yaml', 'extra.yaml'])
    expect(state.files[0]!.source).toBe(example.files[0]!.source)
  })

  it('says it was cancelled and changes nothing when the workspace is dirty and the person declines', async () => {
    stubAnalysis()
    const createProject = vi.fn(useWorkspaceStore.getState().createProject)
    useWorkspaceStore.setState({ dirty: true, createProject })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const before = useWorkspaceStore.getState()
    const filesBefore = before.files

    const opened = await openExample(example)

    expect(opened).toBe('cancelled')
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(createProject).not.toHaveBeenCalled()
    expect(useWorkspaceStore.getState().projectId).toBe(before.projectId)
    expect(useWorkspaceStore.getState().files).toBe(filesBefore)
  })

  it('creates the project without asking when the workspace is clean', async () => {
    stubAnalysis()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)

    const opened = await openExample(example)

    expect(opened).toBe('opened')
    expect(confirm).not.toHaveBeenCalled()
  })

  it('says the save failed and imports nothing when creating the project leaves the open project in place', async () => {
    stubAnalysis()
    const createProject = vi.fn(async () => undefined)
    const importFiles = vi.fn()
    useWorkspaceStore.setState({ createProject, importFiles })
    const before = useWorkspaceStore.getState().projectId

    const opened = await openExample(example)

    expect(createProject).toHaveBeenCalledTimes(1)
    expect(opened).toBe('save-failed')
    expect(importFiles).not.toHaveBeenCalled()
    expect(useWorkspaceStore.getState().projectId).toBe(before)
  })

  it('picks the first free name when the example title is already taken', async () => {
    stubAnalysis()
    const taken: ProjectSummary[] = [
      { id: 'other', name: 'Shop 2', revision: 0, updatedAt: '', lastOpenedAt: '' },
    ]
    useWorkspaceStore.setState({ projectName: 'Shop', availableProjects: taken })

    const opened = await openExample(example)

    expect(opened).toBe('opened')
    expect(useWorkspaceStore.getState().projectName).toBe('Shop 3')
  })
})
