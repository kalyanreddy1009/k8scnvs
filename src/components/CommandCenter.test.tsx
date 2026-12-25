// SPDX-License-Identifier: AGPL-3.0-only
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { type ComponentProps, useCallback, useState } from 'react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SOURCE, useWorkspaceStore } from '../store/workspace'
import { CommandCenter } from './CommandCenter'
import { usePaletteShortcut } from './usePaletteShortcut'

beforeAll(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true,
    value(this: HTMLDialogElement) { this.open = true },
  })
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true,
    value(this: HTMLDialogElement) { this.open = false },
  })
})

const initialState = useWorkspaceStore.getState()

afterEach(() => {
  cleanup()
  useWorkspaceStore.setState(initialState, true)
})

type Callbacks = Omit<ComponentProps<typeof CommandCenter>, 'open' | 'onClose'>

// The app opens the palette through usePaletteShortcut, so the harness wires the same way.
function Harness(props: Callbacks) {
  const [open, setOpen] = useState(false)
  usePaletteShortcut(useCallback(() => setOpen(true), []))
  return <CommandCenter open={open} onClose={() => setOpen(false)} {...props} />
}

function renderCenter(overrides: Partial<Callbacks> = {}) {
  const callbacks: Callbacks = {
    destination: 'architecture',
    onNavigate: vi.fn(),
    onOpenLesson: vi.fn(),
    onToggleTheme: vi.fn(),
    onBrowseExamples: vi.fn(),
    onShowProblems: vi.fn(),
    topBar: { current: null },
    ...overrides,
  }
  render(<Harness {...callbacks} />)
  return callbacks
}

const openWithShortcut = () => fireEvent.keyDown(document, { key: 'k', ctrlKey: true })

describe('CommandCenter', () => {
  it('opens the command palette with Ctrl+K', () => {
    renderCenter()
    expect(screen.queryByRole('combobox', { name: 'Search commands and resources' })).toBeNull()

    openWithShortcut()

    expect(screen.getByRole('dialog', { name: 'Command palette' })).toBeTruthy()
    expect(screen.getByRole('combobox', { name: 'Search commands and resources' })).toBeTruthy()
  })

  it('takes what is typed before its list has loaded, and searches for it afterwards', async () => {
    renderCenter()
    openWithShortcut()

    const input = screen.getByRole('combobox', { name: 'Search commands and resources' })
    expect(document.activeElement).toBe(input)
    fireEvent.change(input, { target: { value: 'simulation lab' } })

    expect((await screen.findAllByRole('option'))[0]!.textContent).toContain('Simulation Lab')
  })

  it('closes on Escape', () => {
    renderCenter()
    openWithShortcut()

    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Search commands and resources' }), { key: 'Escape' })

    expect(screen.queryByRole('combobox', { name: 'Search commands and resources' })).toBeNull()
  })

  it('calls the navigation callback with the page that was chosen', async () => {
    const { onNavigate } = renderCenter()
    openWithShortcut()

    fireEvent.click(await screen.findByRole('option', { name: /Learning Lab/ }))

    await waitFor(() => expect(onNavigate).toHaveBeenCalledWith('learning'))
  })

  it('selects the resource that was chosen', async () => {
    useWorkspaceStore.getState().setSource(DEFAULT_SOURCE)
    useWorkspaceStore.getState().analyzeNow()
    const deployment = useWorkspaceStore.getState().lastValidAnalysis!.graph.nodes
      .find((node) => node.kind === 'Deployment' && node.name === 'storefront')!
    renderCenter()
    openWithShortcut()

    fireEvent.click(await screen.findByRole('option', { name: /storefront.*Deployment/ }))

    await waitFor(() => expect(useWorkspaceStore.getState().selectedNodeId).toBe(deployment.id))
  })
})
