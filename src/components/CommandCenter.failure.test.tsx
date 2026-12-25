// SPDX-License-Identifier: AGPL-3.0-only
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { CommandCenter } from './CommandCenter'

vi.mock('./paletteCommands', () => { throw new Error('offline') })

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

afterEach(cleanup)

const FAILED = 'Search could not load. Reload the page and try again.'

function center(open: boolean) {
  return (
    <CommandCenter
      open={open}
      onClose={vi.fn()}
      destination="architecture"
      onNavigate={vi.fn()}
      onOpenLesson={vi.fn()}
      onToggleTheme={vi.fn()}
      onBrowseExamples={vi.fn()}
      onShowProblems={vi.fn()}
      topBar={{ current: null }}
    />
  )
}

it('says when the list could not load, keeps the typed text, and tries again when reopened', async () => {
  const { rerender } = render(center(true))
  const input = screen.getByRole<HTMLInputElement>('combobox', { name: 'Search commands and resources' })
  fireEvent.change(input, { target: { value: 'pods' } })

  await waitFor(() => expect(screen.getByRole('status').textContent).toBe(FAILED))
  expect(input.value).toBe('pods')

  rerender(center(false))
  rerender(center(true))
  expect(screen.getByRole('status').textContent).toBe('')
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe(FAILED))
})
