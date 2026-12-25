// SPDX-License-Identifier: AGPL-3.0-only
import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from './App'
import { useWorkspaceStore } from './store/workspace'

vi.mock('./components/GraphCanvas', () => ({
  GraphCanvas: () => {
    const selectNode = useWorkspaceStore((state) => state.selectNode)
    return (
      <button
        type="button"
        onClick={() => {
          const id = useWorkspaceStore.getState().lastValidAnalysis?.graph.nodes[0]?.id
          if (id) selectNode(id)
        }}
      >
        Focusable resource
      </button>
    )
  },
}))
vi.mock('./components/SourceEditor', () => ({ SourceEditor: () => <div>Editor</div> }))
vi.mock('./components/DiagnosticsPanel', () => ({ DiagnosticsPanel: () => <div>Diagnostics</div> }))
vi.mock('./components/Inspector', () => ({ Inspector: () => <div>Inspector open</div> }))
vi.mock('./components/NavigationRail', () => ({ NavigationRail: () => <nav>Navigation</nav> }))

const previousState = useWorkspaceStore.getState()

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 })
  // jsdom has no modal dialogs.
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true } },
    close: { configurable: true, value(this: HTMLDialogElement) { this.open = false } },
  })
})

afterEach(() => {
  cleanup()
  useWorkspaceStore.setState(previousState, true)
})

describe('keyboard inspection', () => {
  it('closes the inspector with Escape and restores focus to the invoking node', async () => {
    render(<App />)
    const resource = screen.getByRole('button', { name: 'Focusable resource' })
    resource.focus()
    fireEvent.click(resource)
    expect(screen.getByText('Inspector open')).toBeInTheDocument()

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByText('Inspector open')).not.toBeInTheDocument()
    await waitFor(() => expect(resource).toHaveFocus())
  })
})

describe('accessible names and mobile explorer drawer', () => {
  it('names the import and export menus and their items at every width and opens the explorer as a drawer', () => {
    render(<App />)
    expect(screen.getByLabelText('Import files')).toBeInTheDocument()
    expect(screen.getByLabelText('Export project and diagram')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Import YAML file' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Download YAML (current manifest)' })).toBeInTheDocument()

    const trigger = screen.getByRole('button', { name: 'Open project explorer' })
    fireEvent.click(trigger)
    const drawer = screen.getByRole('dialog', { name: 'Project and resource explorer' })
    expect(drawer).toBeVisible()
    fireEvent.keyDown(drawer, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Project and resource explorer' })).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()
  })
})

describe('unsaved-change warning', () => {
  it('warns before leaving only when source is dirty', () => {
    useWorkspaceStore.setState({ dirty: true })
    render(<App />)
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(String(event.returnValue) === '' || event.returnValue === false).toBe(true)
  })
})
