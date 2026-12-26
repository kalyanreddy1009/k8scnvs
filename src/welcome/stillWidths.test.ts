// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { stillWidths } from './stillWidths'

const FOLDER = resolve(process.cwd(), 'public/welcome/still')

/**
 * The width of the picture itself. An AVIF file keeps it eight bytes after the letters "ispe", and a lossy WebP file
 * six bytes after "VP8 " and its size, in the low 14 bits.
 */
function pictureWidth(file: string): number {
  const bytes = readFileSync(resolve(FOLDER, file))
  if (file.endsWith('.webp')) return bytes.readUInt16LE(bytes.indexOf('VP8 ') + 14) & 0x3fff
  return bytes.readUInt32BE(bytes.indexOf('ispe') + 8)
}

/** Which widths each still has, by its name, such as journey-036. */
function readStills(): Map<string, number[]> {
  const stills = new Map<string, number[]>()
  for (const file of readdirSync(FOLDER)) {
    const [, name, width] = /^(\w+-\d{3})-wide-(\d+)\.avif$/.exec(file) ?? []
    if (name) stills.set(name, [...(stills.get(name) ?? []), Number(width)].sort((a, b) => a - b))
  }
  return stills
}

const stills = readStills()

describe('stillWidths', () => {
  it('covers every shot of the film', () => {
    expect([...new Set([...stills.keys()].map((name) => name.split('-')[0]))].sort())
      .toEqual(['cluster', 'helm', 'journey', 'learn', 'plate', 'simulate'])
  })

  it.each([...stills])('lists exactly the pictures that exist for %s', (name, widths) => {
    expect(widths).toEqual(stillWidths(name.split('-')[0]!))
  })

  it.each(readdirSync(FOLDER))('%s is as wide as its name says', (file) => {
    expect(pictureWidth(file)).toBe(Number(/-(\d+)\.(?:avif|webp)$/.exec(file)?.[1]))
  })
})
