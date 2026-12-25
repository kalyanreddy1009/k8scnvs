// SPDX-License-Identifier: AGPL-3.0-only
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { ResourceName } from './ResourceName'

afterEach(() => {
  cleanup()
})

describe('ResourceName', () => {
  it('keeps the full name as text and hides only the word "expected" from sight', () => {
    const { container } = render(<ResourceName name="storefront · expected Pod 12" />)

    const text = container.textContent!.replace(/\s+/g, ' ')
    expect(text).toBe('storefront · expected Pod 12')
    expect(container.querySelector('.visually-hidden')?.textContent).toBe('expected ')
  })

  it('renders a plain name unchanged, with no split markup', () => {
    const { container } = render(<ResourceName name="web" />)

    expect(container.textContent).toBe('web')
    expect(container.querySelector('.split-name')).toBeNull()
    expect(container.querySelector('.visually-hidden')).toBeNull()
  })
})
