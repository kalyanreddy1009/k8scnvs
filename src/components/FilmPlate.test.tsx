// SPDX-License-Identifier: AGPL-3.0-only
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { FilmPlate } from './FilmPlate'

describe('FilmPlate', () => {
  it('falls back to the smallest still, and fills the window unless told otherwise', () => {
    const { container } = render(<FilmPlate still="plate-000" />)
    const image = container.querySelector('img')!
    expect(image.getAttribute('src')).toMatch(/\/welcome\/still\/plate-000-wide-1920\.avif$/)
    expect(image.getAttribute('sizes')).toBe('100vw')
  })

  it('offers the 1920 and 2560 pixel stills, and no wider', () => {
    const { container } = render(<FilmPlate still="journey-036" sizes="50vw" />)
    const image = container.querySelector('img')!
    expect(image.getAttribute('srcset')).toMatch(
      /^\S+journey-036-wide-1920\.avif 1920w, \S+journey-036-wide-2560\.avif 2560w$/,
    )
    expect(image.getAttribute('sizes')).toBe('50vw')
  })
})
