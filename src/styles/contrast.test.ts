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
  it('keeps muted text at 4.5:1 or better in both themes', () => {
    const darkMuted = hexAfter(tokens, '--muted')
    const lightMuted = tokens.match(/\[data-theme="light"\][\s\S]*?--muted:\s*(#[0-9a-fA-F]{6})/)?.[1]
    expect(lightMuted).toBeDefined()
    expect(contrastRatio(darkMuted, '#111318')).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(lightMuted!, '#f7f7f4')).toBeGreaterThanOrEqual(4.5)
  })

  it('keeps editor comments at 4.5:1 or better in both themes', () => {
    const comments = [...editorSource.matchAll(/token: 'comment', foreground: '([0-9A-Fa-f]{6})'/g)].map((match) => match[1]!)
    expect(comments).toHaveLength(2)
    expect(contrastRatio(comments[0]!, '#0d0f12')).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(comments[1]!, '#f0f0ed')).toBeGreaterThanOrEqual(4.5)
  })

  it('supports increased contrast', () => {
    expect(readFileSync(resolve(stylesDirectory, 'preferences.css'), 'utf8')).toContain('@media (prefers-contrast: more)')
  })

  it.each(stylesheets)('%s has no text smaller than 11px', (name) => {
    const css = readFileSync(resolve(stylesDirectory, name), 'utf8')
    expect(css.match(/font-size:\s*(?:\d|10)(?:\.\d+)?px/g) ?? []).toEqual([])
  })
})
