// SPDX-License-Identifier: AGPL-3.0-only
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { FileName } from './FileName'

afterEach(() => cleanup())

describe('FileName', () => {
  it('shows a plain name as it is', () => {
    const { container } = render(<FileName name="web.yaml" />)
    expect(container.textContent).toBe('web.yaml')
  })

  it('splits the folder from the file and says the whole name once', () => {
    const { container } = render(<button type="button"><FileName name="fleet/eu/web.yaml" /></button>)
    expect(container.querySelector('.file-folder')?.textContent).toBe('fleet/eu/')
    expect(container.querySelector('.file-base')?.textContent).toBe('web.yaml')
    expect(screen.getByRole('button', { name: 'fleet/eu/web.yaml' })).toBeTruthy()
  })
})
