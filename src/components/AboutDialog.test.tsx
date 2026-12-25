// SPDX-License-Identifier: AGPL-3.0-only
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { AboutDialog } from './AboutDialog'

// The version is read from src/version.ts. Tests set it per case; '' is the development build.
const versionState = vi.hoisted(() => ({ appVersion: '' }))
vi.mock('../version', () => ({
  get appVersion() { return versionState.appVersion },
}))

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

afterEach(() => {
  cleanup()
  versionState.appVersion = ''
})

describe('AboutDialog', () => {
  it('shows the development build label when no release version is set', () => {
    versionState.appVersion = ''
    render(<AboutDialog open onClose={vi.fn()} />)

    expect(screen.getByText('Development build')).toBeTruthy()
  })

  it('shows the released version from src/version.ts', () => {
    versionState.appVersion = '1.2.3'
    render(<AboutDialog open onClose={vi.fn()} />)

    expect(screen.getByText('Version 1.2.3')).toBeTruthy()
    expect(screen.queryByText('Development build')).toBeNull()
  })

  it('renders a labelled modal dialog with the product name', () => {
    render(<AboutDialog open onClose={vi.fn()} />)

    const dialog = screen.getByRole('dialog', { name: 'k8scnvs' })
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(screen.getByText('Licensed under AGPL-3.0-only. A commercial licence is also available.')).toBeTruthy()
  })

  it('links to the source, the commercial licence and the third-party notices in a new tab', () => {
    render(<AboutDialog open onClose={vi.fn()} />)

    const expected: Array<[string, string]> = [
      ['Source code', 'https://github.com/kalyanreddy1009/k8scnvs'],
      ['Commercial licence', 'https://github.com/kalyanreddy1009/k8scnvs/blob/main/COMMERCIAL-LICENSE.md'],
      ['Third-party notices', 'https://github.com/kalyanreddy1009/k8scnvs/blob/main/docs/THIRD_PARTY_NOTICES.md'],
    ]
    for (const [name, href] of expected) {
      const link = screen.getByRole('link', { name })
      expect(link.getAttribute('href')).toBe(href)
      expect(link.getAttribute('target')).toBe('_blank')
      expect(link.getAttribute('rel')).toBe('noopener noreferrer')
    }
  })

  it('calls onClose when Escape is pressed', () => {
    const onClose = vi.fn()
    render(<AboutDialog open onClose={onClose} />)

    fireEvent(screen.getByRole('dialog', { name: 'k8scnvs' }), new Event('cancel', { cancelable: true }))

    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('closes the native dialog when the open prop becomes false', () => {
    const { rerender } = render(<AboutDialog open onClose={vi.fn()} />)
    const dialog = screen.getByRole('dialog', { name: 'k8scnvs' }) as HTMLDialogElement
    expect(dialog.open).toBe(true)

    rerender(<AboutDialog open={false} onClose={vi.fn()} />)

    expect(dialog.open).toBe(false)
  })
})
