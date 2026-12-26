// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { cutIntoTiles, TILES } from './tiles'

const PAGE = readFileSync(resolve(process.cwd(), 'welcome/index.html'), 'utf8')

describe('TILES', () => {
  it('has the panels of every app picture on the page, and of no other', () => {
    const used = [...PAGE.matchAll(/data-tiles="(\w+)"/g)].map(([, name]) => name)
    expect(used.sort()).toEqual(Object.keys(TILES).sort())
  })

  it.each(Object.entries(TILES))('covers all of %s, with no panel over another', (_name, tiles) => {
    const area = tiles.reduce((sum, { box: [, , width, height] }) => sum + width * height, 0)
    expect(area).toBeCloseTo(100 * 100, 3)
    for (const { box: [left, top, width, height] } of tiles) {
      expect(Math.min(left, top)).toBeGreaterThanOrEqual(0)
      expect(left + width).toBeLessThanOrEqual(100.001)
      expect(top + height).toBeLessThanOrEqual(100.001)
    }
    // Off the round numbers, so no place lies exactly on an edge.
    for (let x = 0.47; x < 100; x += 1) {
      for (let y = 0.47; y < 100; y += 1) {
        const here = tiles.filter(({ box: [left, top, width, height] }) => x > left && x < left + width && y > top && y < top + height)
        if (here.length !== 1) expect.fail(`${here.length} panels at ${x}%, ${y}%`)
      }
    }
  })

  it.each(Object.entries(TILES))('brings the panels of %s in from at least three sides', (_name, tiles) => {
    expect(new Set(tiles.map(({ from }) => from)).size).toBeGreaterThanOrEqual(3)
  })
})

describe('cutIntoTiles', () => {
  it('shows each part of the picture where it belongs, hidden from assistive technology', () => {
    const picture = new Image()
    picture.alt = 'The app'
    picture.src = '/welcome/app-studio.webp'
    const [tile] = cutIntoTiles(picture, [{ box: [50, 20, 25, 40], from: 'right' }])
    const copy = tile!.querySelector('img')!
    expect(tile!.getAttribute('aria-hidden')).toBe('true')
    expect(tile!.style).toMatchObject({ left: '50%', top: '20%', width: '25%', height: '40%' })
    expect(copy.alt).toBe('')
    expect(copy.src).toBe(picture.src)
    expect(copy.style).toMatchObject({ left: '-200%', top: '-50%', width: '400%', height: '250%' })
    expect(picture.alt).toBe('The app')
  })
})
