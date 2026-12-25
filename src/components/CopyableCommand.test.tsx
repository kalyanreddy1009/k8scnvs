// SPDX-License-Identifier: AGPL-3.0-only
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CopyableCommand } from './CopyableCommand'

function stubClipboard(writeText: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
}

async function clickCopy() {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Copy source command' }))
  })
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  window.getSelection()?.removeAllRanges()
  Reflect.deleteProperty(navigator, 'clipboard')
})

describe('CopyableCommand', () => {
  it('copies the command, says Copied, then returns to Copy after two seconds', async () => {
    vi.useFakeTimers()
    const writeText = vi.fn().mockResolvedValue(undefined)
    stubClipboard(writeText)
    const { container } = render(<CopyableCommand label="source command" command="npm run helper:dev" />)

    await clickCopy()

    expect(writeText).toHaveBeenCalledWith('npm run helper:dev')
    expect(screen.getByRole('button').textContent).toBe('Copied')
    expect(container.querySelector('[aria-live="polite"]')?.textContent).toBe('Copied')

    act(() => vi.advanceTimersByTime(2000))

    expect(screen.getByRole('button').textContent).toBe('Copy')
    expect(container.querySelector('[aria-live="polite"]')?.textContent).toBe('')
  })

  it('selects the command and names the shortcut when the clipboard refuses', async () => {
    stubClipboard(vi.fn().mockRejectedValue(new Error('denied')))
    render(<CopyableCommand label="source command" command="npm run helper:dev" />)

    await clickCopy()

    expect(screen.getByText(/^Press (Ctrl|Cmd)\+C to copy$/)).toBeTruthy()
    expect(window.getSelection()?.toString()).toBe('npm run helper:dev')
  })

  it('selects the command when there is no clipboard at all', async () => {
    render(<CopyableCommand label="source command" command="npm run cluster:dev" />)

    await clickCopy()

    expect(screen.getByText(/to copy$/)).toBeTruthy()
    expect(window.getSelection()?.toString()).toBe('npm run cluster:dev')
  })
})
