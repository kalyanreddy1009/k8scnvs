// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const stylesDirectory = resolve(process.cwd(), 'src/styles')
const stylesheets = readdirSync(stylesDirectory).filter((name) => name.endsWith('.css'))
const tokens = readFileSync(resolve(stylesDirectory, 'tokens.css'), 'utf8')
const editorSource = readFileSync(resolve(process.cwd(), 'src/components/monacoThemes.ts'), 'utf8')

function rgb(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}

function luminance(hex: string): number {
  return rgb(hex).reduce((sum, channel, index) => {
    const normalized = channel / 255
    const linear = normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4
    return sum + linear * [0.2126, 0.7152, 0.0722][index]!
  }, 0)
}

function contrastRatio(foreground: string, background: string): number {
  const first = luminance(foreground)
  const second = luminance(background)
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05)
}

function hexAfter(source: string, token: string): string {
  const match = source.match(new RegExp(`${token}:\\s*(#[0-9a-fA-F]{6})`))
  if (!match?.[1]) throw new Error(`Missing color token ${token}`)
  return match[1]
}

describe('theme and editor contrast', () => {
  const lightStart = tokens.indexOf(':root[data-theme="light"]')
  const themes = [['dark', tokens.slice(0, lightStart)], ['light', tokens.slice(lightStart)]] as const
  const inks = ['--text', '--text-soft', '--secondary', '--muted', '--selection', '--error', '--warning', '--info', '--added']
  const grounds = ['--canvas', '--surface', '--surface-raised', '--surface-hover', '--editor']

  it.each(themes)('keeps every text colour at 4.5:1 or better on every surface in the %s theme', (_, css) => {
    const failures = inks.flatMap((ink) => grounds
      .filter((ground) => contrastRatio(hexAfter(css, ink), hexAfter(css, ground)) < 4.5)
      .map((ground) => `${ink} on ${ground}`))
    expect(failures).toEqual([])
  })

  it.each(themes)('keeps button text at 4.5:1 or better in the %s theme', (_, css) => {
    const label = hexAfter(css, '--action-text')
    expect(contrastRatio(label, hexAfter(css, '--action'))).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(label, hexAfter(css, '--action-hover'))).toBeGreaterThanOrEqual(4.5)
  })

  it('keeps editor comments at 4.5:1 or better in both themes', () => {
    const comments = [...editorSource.matchAll(/token: 'comment', foreground: '([0-9A-Fa-f]{6})'/g)].map((match) => match[1]!)
    expect(comments).toHaveLength(2)
    // The line being edited is the brighter of the two grounds in the dark theme and the darker one in the light theme.
    const currentLines = [...editorSource.matchAll(/'editor\.lineHighlightBackground': '(#[0-9A-Fa-f]{6})'/g)].map((match) => match[1]!)
    expect(contrastRatio(`#${comments[0]}`, currentLines[0]!)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(`#${comments[1]}`, currentLines[1]!)).toBeGreaterThanOrEqual(4.5)
  })

  it('supports increased contrast', () => {
    expect(readFileSync(resolve(stylesDirectory, 'preferences.css'), 'utf8')).toContain('@media (prefers-contrast: more)')
  })

  it.each(stylesheets)('%s has no text smaller than 11px', (name) => {
    const css = readFileSync(resolve(stylesDirectory, name), 'utf8')
    expect(css.match(/font-size:\s*(?:\d|10)(?:\.\d+)?px/g) ?? []).toEqual([])
  })
})
