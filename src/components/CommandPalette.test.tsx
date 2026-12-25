// SPDX-License-Identifier: AGPL-3.0-only
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { Box } from 'lucide-react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { CommandPalette } from './CommandPalette'
import type { Command } from './commandSearch'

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

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
})

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
  vi.useRealTimers()
})

function makeCommands(): Command[] {
  return [
    { id: 'go', title: 'Architecture', group: 'Go to', icon: Box, run: vi.fn() },
    { id: 'off', title: 'Export', group: 'Actions', icon: Box, disabled: true, run: vi.fn() },
    { id: 'import', title: 'Import files', group: 'Actions', icon: Box, shortcut: 'Ctrl+O', run: vi.fn() },
    { id: 'web', title: 'web', group: 'Resources', detail: 'Deployment · boutique', icon: Box, run: vi.fn() },
  ]
}

const input = () => screen.getByRole('combobox', { name: 'Search commands and resources' })
const activeTitle = () => document.getElementById(input().getAttribute('aria-activedescendant') ?? '')?.textContent
const press = (key: string) => fireEvent.keyDown(input(), { key })
const type = (value: string) => fireEvent.change(input(), { target: { value } })

function Harness({ commands }: { commands: Command[] }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>Opener</button>
      <CommandPalette open={open} commands={commands} onClose={() => setOpen(false)} />
    </>
  )
}

describe('CommandPalette', () => {
  it('renders nothing interactive while closed', () => {
    render(<CommandPalette open={false} commands={makeCommands()} onClose={vi.fn()} />)

    expect(screen.queryByRole('combobox')).toBeNull()
  })

  it('opens a labelled dialog with a focused combobox, grouped options and the first row active', () => {
    render(<CommandPalette open commands={makeCommands()} onClose={vi.fn()} />)

    expect(screen.getByRole('dialog', { name: 'Command palette' })).toBeTruthy()
    expect(document.activeElement).toBe(input())
    expect(input().getAttribute('aria-expanded')).toBe('true')
    expect(input().getAttribute('aria-controls')).toBe(screen.getByRole('listbox').id)
    expect(screen.getByRole('group', { name: 'Actions' })).toBeTruthy()
    expect(activeTitle()).toBe('Architecture')
    expect(screen.getByRole('option', { name: /Architecture/ }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('option', { name: /Export/ }).getAttribute('aria-disabled')).toBe('true')
  })

  it('moves with the arrow keys, wrapping and skipping disabled rows', () => {
    render(<CommandPalette open commands={makeCommands()} onClose={vi.fn()} />)

    press('ArrowDown')
    expect(activeTitle()).toContain('Import files')
    press('ArrowDown')
    press('ArrowDown')
    expect(activeTitle()).toBe('Architecture')
    press('ArrowUp')
    expect(activeTitle()).toContain('web')
  })

  it('moves by eight with the page keys without wrapping and leaves Home and End to the caret', () => {
    const commands = Array.from({ length: 20 }, (_, index): Command => (
      { id: `c${index}`, title: `Item ${index}`, group: 'Actions', icon: Box, run: vi.fn() }
    ))
    render(<CommandPalette open commands={commands} onClose={vi.fn()} />)

    press('PageDown')
    expect(activeTitle()).toBe('Item 8')
    expect(press('End')).toBe(true)
    expect(press('Home')).toBe(true)
    expect(activeTitle()).toBe('Item 8')
    press('PageDown')
    press('PageDown')
    expect(activeTitle()).toBe('Item 19')
    press('PageUp')
    press('PageUp')
    press('PageUp')
    expect(activeTitle()).toBe('Item 0')
  })

  it('closes first and runs the command on the next frame when Enter is pressed', () => {
    const calls: string[] = []
    const commands = makeCommands().map((command) => ({ ...command, run: () => calls.push('run') }))
    render(<CommandPalette open commands={commands} onClose={() => calls.push('close')} />)

    press('Enter')
    expect(calls).toEqual(['close'])
    act(() => { vi.advanceTimersToNextFrame() })
    expect(calls).toEqual(['close', 'run'])
  })

  it('runs a clicked row but never a disabled one', () => {
    const commands = makeCommands()
    const onClose = vi.fn()
    render(<CommandPalette open commands={commands} onClose={onClose} />)

    fireEvent.click(screen.getByRole('option', { name: /Export/ }))
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('option', { name: /web/ }))
    act(() => { vi.advanceTimersToNextFrame() })
    expect(commands[1].run).not.toHaveBeenCalled()
    expect(commands[3].run).toHaveBeenCalledTimes(1)
  })

  it('sets the active row on pointer move but ignores disabled rows', () => {
    render(<CommandPalette open commands={makeCommands()} onClose={vi.fn()} />)

    fireEvent.pointerMove(screen.getByRole('option', { name: /web/ }))
    expect(activeTitle()).toContain('web')
    fireEvent.pointerMove(screen.getByRole('option', { name: /Export/ }))
    expect(activeTitle()).toContain('web')
  })

  it('filters while typing, resets the active row and announces the count', () => {
    render(<CommandPalette open commands={makeCommands()} onClose={vi.fn()} />)

    press('ArrowDown')
    type('boutique')

    expect(screen.getAllByRole('option')).toHaveLength(1)
    expect(activeTitle()).toContain('web')
    expect(screen.getByText('1 result')).toBeTruthy()
  })

  it('shows an empty message and does nothing on Enter when nothing matches', () => {
    const onClose = vi.fn()
    render(<CommandPalette open commands={makeCommands()} onClose={onClose} />)

    type('zzz')
    press('ArrowDown')
    press('Enter')

    expect(screen.getByRole('status').textContent).toBe('Nothing matches “zzz”.')
    expect(screen.queryAllByRole('option')).toHaveLength(0)
    expect(input().getAttribute('aria-expanded')).toBe('false')
    expect(input().hasAttribute('aria-activedescendant')).toBe(false)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('shows a notice instead of the empty message while there is no list', () => {
    render(<CommandPalette open commands={[]} notice="Loading…" onClose={vi.fn()} />)
    type('zzz')

    expect(screen.getByRole('status').textContent).toBe('Loading…')
  })

  it('closes on a backdrop click but not on a click inside the panel', () => {
    const onClose = vi.fn()
    render(<CommandPalette open commands={makeCommands()} onClose={onClose} />)
    const dialog = screen.getByRole('dialog')

    fireEvent.pointerDown(input())
    fireEvent.click(input())
    fireEvent.pointerDown(input())
    fireEvent.click(dialog)
    expect(onClose).not.toHaveBeenCalled()

    fireEvent.pointerDown(dialog)
    fireEvent.click(dialog)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('closes on Escape, on the cancel event and on Ctrl+K', () => {
    const onClose = vi.fn()
    render(<CommandPalette open commands={makeCommands()} onClose={onClose} />)

    expect(press('Escape')).toBe(false)
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }))
    expect(fireEvent.keyDown(input(), { key: 'k', ctrlKey: true })).toBe(false)

    expect(onClose).toHaveBeenCalledTimes(3)
  })

  it('keeps key events away from document listeners', () => {
    const listener = vi.fn()
    for (const name of ['keydown', 'keyup']) document.addEventListener(name, listener)
    render(<CommandPalette open commands={makeCommands()} onClose={vi.fn()} />)

    for (const key of ['Escape', 'ArrowDown', 'a']) {
      fireEvent.keyDown(input(), { key })
      fireEvent.keyUp(input(), { key })
    }

    expect(listener).not.toHaveBeenCalled()
    for (const name of ['keydown', 'keyup']) document.removeEventListener(name, listener)
  })

  it('returns focus to the opener and starts with an empty query each time', () => {
    render(<Harness commands={makeCommands()} />)
    const opener = screen.getByRole('button', { name: 'Opener' })
    opener.focus()
    fireEvent.click(opener)
    type('web')

    press('Escape')
    expect(document.activeElement).toBe(opener)

    fireEvent.click(opener)
    expect((input() as HTMLInputElement).value).toBe('')
  })

  it('moves focus to the main region when the previously focused element is gone', () => {
    const main = document.body.appendChild(document.createElement('main'))
    const temporary = document.body.appendChild(document.createElement('button'))
    temporary.focus()
    const commands = makeCommands()
    const { rerender } = render(<CommandPalette open commands={commands} onClose={vi.fn()} />)
    temporary.remove()

    rerender(<CommandPalette open={false} commands={commands} onClose={vi.fn()} />)

    expect(document.activeElement).toBe(main)
  })
})
