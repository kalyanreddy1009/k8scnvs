// SPDX-License-Identifier: AGPL-3.0-only
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useEffect, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { selectDisplayedGraph, useWorkspaceStore } from '../store/workspace'
import { GUIDE_RESET_EVENT, GUIDE_STORAGE_KEY, showGuide } from './guideSteps'
import { StudioGuide } from './StudioGuide'

const initialState = useWorkspaceStore.getState()

interface Props {
  simulationSeen?: boolean
  onOpenSimulation?: () => void
  onImport?: (trigger: HTMLElement) => void
}

function renderGuide(props: Props = {}) {
  const callbacks = {
    onOpenSimulation: props.onOpenSimulation ?? vi.fn(),
    onImport: props.onImport ?? vi.fn(),
  }
  const view = render(<StudioGuide {...callbacks} simulationSeen={props.simulationSeen ?? false} />)
  const rerenderWith = (simulationSeen: boolean) => view.rerender(<StudioGuide {...callbacks} simulationSeen={simulationSeen} />)
  return { ...view, rerenderWith, callbacks }
}

/** Holds the Simulation Lab state the way App does, including its reset listener. */
function AppLikeHost() {
  const [simulationSeen, setSimulationSeen] = useState(false)
  useEffect(() => {
    const reset = () => setSimulationSeen(false)
    window.addEventListener(GUIDE_RESET_EVENT, reset)
    return () => window.removeEventListener(GUIDE_RESET_EVENT, reset)
  }, [])
  return (
    <StudioGuide onOpenSimulation={() => setSimulationSeen(true)} onImport={vi.fn()} simulationSeen={simulationSeen} />
  )
}

const stored = () => JSON.parse(window.localStorage.getItem(GUIDE_STORAGE_KEY) ?? 'null')
const currentText = () => document.querySelector('.studio-guide-text')?.textContent

beforeEach(() => {
  window.localStorage.clear()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  useWorkspaceStore.setState(initialState, true)
  window.localStorage.clear()
})

describe('StudioGuide', () => {
  it('suggests the first step with its action and position', () => {
    renderGuide()
    expect(screen.getByRole('heading', { name: 'Guide', level: 2 })).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Next')
    expect(currentText()).toBe('Change a value in the YAML, such as replicas. The diagram follows as you type.')
    expect(screen.getByRole('button', { name: 'Go to the YAML' })).toHaveClass('button', 'secondary', 'compact-button')
    expect(screen.getByText('1 of 4')).toBeInTheDocument()
  })

  it('notices an edit typed into the active file', () => {
    renderGuide()
    act(() => useWorkspaceStore.getState().setSource(`${useWorkspaceStore.getState().source}\n# changed\n`))
    expect(currentText()).toBe('Pick a card to light up everything it is connected to.')
    expect(stored().done).toEqual(['edit'])
  })

  it('does not count an import as an edit', () => {
    renderGuide()
    act(() => useWorkspaceStore.getState().importSource('other.yaml', 'apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: x\n'))
    expect(stored().done).toEqual(['import'])
    expect(currentText()).toContain('Change a value in the YAML')
  })

  it('notices a card being picked', () => {
    renderGuide()
    const node = selectDisplayedGraph(useWorkspaceStore.getState()).nodes[0]!
    act(() => useWorkspaceStore.getState().selectNode(node.id))
    expect(currentText()).toBe('Change a value in the YAML, such as replicas. The diagram follows as you type.')
    expect(stored().done).toEqual(['path'])
  })

  it('does not count a saved project loaded after mount as an edit', () => {
    renderGuide()
    act(() => useWorkspaceStore.setState({
      projectId: 'saved-project',
      activeVariantId: 'saved-variant',
      files: [{ id: 'saved-file', name: 'saved.yaml', source: 'apiVersion: v1\n', savedSource: 'apiVersion: v1\n', revision: 0, containsSecret: false }],
      activeFileId: 'saved-file',
      fileName: 'saved.yaml',
      source: 'apiVersion: v1\n',
    }))
    expect(stored()).toEqual({ done: [], hidden: false })
    expect(currentText()).toBe('Change a value in the YAML, such as replicas. The diagram follows as you type.')
  })

  it('notices an edit to the loaded saved project', () => {
    renderGuide()
    act(() => useWorkspaceStore.setState({
      projectId: 'saved-project',
      activeVariantId: 'saved-variant',
      files: [{ id: 'saved-file', name: 'saved.yaml', source: 'apiVersion: v1\n', savedSource: 'apiVersion: v1\n', revision: 0, containsSecret: false }],
      activeFileId: 'saved-file',
      fileName: 'saved.yaml',
      source: 'apiVersion: v1\n',
    }))
    act(() => useWorkspaceStore.getState().setSource('apiVersion: v1\nkind: ConfigMap\n'))
    expect(stored().done).toEqual(['edit'])
  })

  it('does not count a switch to a variant with other text as an edit', () => {
    renderGuide()
    act(() => useWorkspaceStore.setState({
      activeVariantId: 'other-variant',
      source: 'apiVersion: v1\nkind: Service\n',
    }))
    expect(stored()).toEqual({ done: [], hidden: false })
  })

  it('notices the Simulation Lab being opened', () => {
    const { rerenderWith } = renderGuide()
    rerenderWith(true)
    expect(stored().done).toEqual(['simulate'])
    expect(currentText()).toContain('Change a value in the YAML')
  })

  it('notices an import that replaces the files', () => {
    renderGuide()
    act(() => useWorkspaceStore.getState().importFiles([{ fileName: 'a.yaml', source: 'apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: a\n' }]))
    expect(stored().done).toEqual(['import'])
  })

  it('accepts the steps in any order and moves to the first one not done', () => {
    const { rerenderWith } = renderGuide()
    rerenderWith(true)
    act(() => useWorkspaceStore.getState().importFiles([{ fileName: 'a.yaml', source: 'apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: a\n' }]))
    expect([...stored().done].sort()).toEqual(['import', 'simulate'])
    expect(currentText()).toBe('Change a value in the YAML, such as replicas. The diagram follows as you type.')
    expect(screen.getByText('1 of 4')).toBeInTheDocument()
  })

  it('shows the import step last when it is the only one left', () => {
    window.localStorage.setItem(GUIDE_STORAGE_KEY, JSON.stringify({ done: ['edit', 'path', 'simulate'], hidden: false }))
    renderGuide()
    expect(currentText()).toBe('Bring your own files: YAML, a folder or a ZIP. They stay in this browser.')
    expect(screen.getByRole('button', { name: 'Import' })).toBeInTheDocument()
    expect(screen.getByText('4 of 4')).toBeInTheDocument()
  })

  it('ends with a Done button that hides the guide', () => {
    window.localStorage.setItem(GUIDE_STORAGE_KEY, JSON.stringify({ done: ['edit', 'path', 'simulate'], hidden: false }))
    const { rerenderWith } = renderGuide()
    rerenderWith(true)
    act(() => useWorkspaceStore.getState().importFiles([{ fileName: 'c.yaml', source: 'apiVersion: v1\n' }]))
    expect(currentText()).toBe('That is the whole tour. Your project saves itself in this browser.')
    expect(screen.queryByText('1 of 4')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(screen.queryByRole('status')).toBeNull()
    expect(stored().hidden).toBe(true)
  })

  it('renders nothing when every step was done before it opened', () => {
    window.localStorage.setItem(GUIDE_STORAGE_KEY, JSON.stringify({ done: ['edit', 'path', 'simulate', 'import'], hidden: false }))
    renderGuide()
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Guide' })).toBeNull()
  })

  it('stays hidden after hiding, across a fresh mount', () => {
    const first = renderGuide()
    fireEvent.click(screen.getByRole('button', { name: 'Hide guide' }))
    expect(screen.queryByRole('status')).toBeNull()
    expect(stored()).toEqual({ done: [], hidden: true })
    first.unmount()
    renderGuide()
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('keeps the action button element when the suggestion moves on', () => {
    renderGuide()
    const button = screen.getByRole('button', { name: 'Go to the YAML' })
    act(() => useWorkspaceStore.getState().setSource('apiVersion: v1\n'))
    expect(screen.getByRole('button', { name: 'Show me' })).toBe(button)
  })

  it('selects a Service for Show me', () => {
    window.localStorage.setItem(GUIDE_STORAGE_KEY, JSON.stringify({ done: ['edit'], hidden: false }))
    renderGuide()
    fireEvent.click(screen.getByRole('button', { name: 'Show me' }))
    const selected = useWorkspaceStore.getState().selectedNodeId
    const service = selectDisplayedGraph(useWorkspaceStore.getState()).nodes.find((node) => node.kind === 'Service')
    expect(service).toBeDefined()
    expect(selected).toBe(service!.id)
  })

  it('opens the simulation from its step', () => {
    window.localStorage.setItem(GUIDE_STORAGE_KEY, JSON.stringify({ done: ['edit', 'path'], hidden: false }))
    const { callbacks } = renderGuide()
    fireEvent.click(screen.getByRole('button', { name: 'Open Simulation' }))
    expect(callbacks.onOpenSimulation).toHaveBeenCalledTimes(1)
  })

  it('passes its own button to the import action', () => {
    window.localStorage.setItem(GUIDE_STORAGE_KEY, JSON.stringify({ done: ['edit', 'path', 'simulate'], hidden: false }))
    const { callbacks } = renderGuide()
    const button = screen.getByRole('button', { name: 'Import' })
    fireEvent.click(button)
    expect(callbacks.onImport).toHaveBeenCalledWith(button)
  })

  it('moves focus to the Studio before it closes, so focus is not lost', () => {
    render(
      <main className="workbench" tabIndex={-1}>
        <StudioGuide onOpenSimulation={vi.fn()} onImport={vi.fn()} simulationSeen={false} />
      </main>,
    )
    const hide = screen.getByRole('button', { name: 'Hide guide' })
    hide.focus()
    fireEvent.click(hide)
    expect(screen.queryByRole('status')).toBeNull()
    expect(document.activeElement).toBe(document.querySelector('main.workbench'))
  })

  it('starts again from the first step, including the Simulation Lab, when the guide is shown again', () => {
    window.localStorage.setItem(GUIDE_STORAGE_KEY, JSON.stringify({ done: ['edit', 'path'], hidden: false }))
    render(<AppLikeHost />)
    fireEvent.click(screen.getByRole('button', { name: 'Open Simulation' }))
    expect(stored().done).toEqual(['edit', 'path', 'simulate'])

    act(() => showGuide())
    expect(stored()).toEqual({ done: [], hidden: false })
    expect(currentText()).toBe('Change a value in the YAML, such as replicas. The diagram follows as you type.')
    expect(screen.getByText('1 of 4')).toBeInTheDocument()
  })

  it('still works when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new DOMException('blocked', 'SecurityError') })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('blocked', 'SecurityError') })
    renderGuide()
    act(() => useWorkspaceStore.getState().setSource('apiVersion: v1\n'))
    expect(currentText()).toBe('Pick a card to light up everything it is connected to.')
    fireEvent.click(screen.getByRole('button', { name: 'Hide guide' }))
    expect(screen.queryByRole('status')).toBeNull()
  })
})
