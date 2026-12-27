// SPDX-License-Identifier: AGPL-3.0-only
import { act, cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { analyzeManifest } from '../core'
import { useWorkspaceStore } from '../store/workspace'
import { ProjectExplorer } from './ProjectExplorer'

// Counts how often a resource row draws its name, to prove that typing does not redraw rows.
const renders = vi.hoisted(() => ({ count: 0 }))
vi.mock('./ResourceName', async (original) => {
  const actual = await original<typeof import('./ResourceName')>()
  return {
    ...actual,
    ResourceName: (props: { name: string }) => {
      renders.count += 1
      return <actual.ResourceName {...props} />
    },
  }
})

const initialState = useWorkspaceStore.getState()

afterEach(() => {
  cleanup()
  useWorkspaceStore.setState(initialState, true)
  renders.count = 0
})

const source = `apiVersion: v1
kind: ConfigMap
metadata:
  name: alpha
  namespace: web
data:
  mode: test
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: beta
  namespace: web
data:
  mode: test
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: gamma
  namespace: web
data:
  mode: test
`

function loadSource(text: string) {
  const analysis = analyzeManifest(text, 'project.yaml')
  expect(analysis.valid).toBe(true)
  useWorkspaceStore.setState({
    currentAnalysis: analysis,
    lastValidAnalysis: analysis,
    selectedNodeId: null,
    selectedEdgeId: null,
  })
}

describe('ProjectExplorer', () => {
  it('lists the project files and resources', () => {
    loadSource(source)
    const { container } = render(<ProjectExplorer onCollapse={() => {}} />)

    const files = screen.getByRole('group', { name: 'Project files' })
    expect(within(files).getByRole('button', { current: 'page' })).toBeTruthy()
    expect(container.querySelectorAll('.resource-row')).toHaveLength(3)
  })

  it('does not redraw resource rows while the editor text is typed', () => {
    loadSource(source)
    render(<ProjectExplorer onCollapse={() => {}} />)
    const before = renders.count
    expect(before).toBeGreaterThan(0)

    let text = useWorkspaceStore.getState().source
    for (const character of 'typing!') {
      text += character
      act(() => useWorkspaceStore.getState().setSource(text))
    }

    expect(renders.count).toBe(before)
    expect(screen.getByRole('group', { name: 'Project files' }).querySelector('.unsaved-dot')).not.toBeNull()
  })
})
