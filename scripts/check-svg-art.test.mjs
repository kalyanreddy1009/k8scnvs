// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { checkAssetDirectory, checkSvg, xmlProblems } from './check-svg-art.mjs'

const GOOD = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><title>t</title><desc>d</desc><style>@media (prefers-reduced-motion: reduce) { * { animation: none !important; } }</style><rect width="1" height="1"/></svg>`
const dirs = []
afterEach(() => { while (dirs.length) rmSync(dirs.pop(), { recursive: true, force: true }) })
const makeDir = (files) => {
  const dir = mkdtempSync(join(tmpdir(), 'svg-art-'))
  dirs.push(dir)
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body)
  return dir
}

describe('xmlProblems', () => {
  it('accepts well-formed documents', () => expect(xmlProblems(GOOD)).toEqual([]))
  it('rejects mismatched tags', () => expect(xmlProblems('<a><b></a></b>')).not.toEqual([]))
  it('rejects unquoted attributes', () => expect(xmlProblems('<a x=1/>')).not.toEqual([]))
  it('rejects unescaped ampersands', () => expect(xmlProblems('<a>1 & 2</a>')).not.toEqual([]))
  it('rejects unclosed elements', () => expect(xmlProblems('<a><b/>')).not.toEqual([]))
})

describe('checkSvg', () => {
  it('passes a compliant file', () => expect(checkSvg('ok.svg', GOOD)).toEqual([]))
  it.each([
    ['script', GOOD.replace('<rect', '<script>1</script><rect'), 'script'],
    ['foreignObject', GOOD.replace('<rect', '<foreignObject/><rect'), 'foreignObject'],
    ['external href', GOOD.replace('<rect', '<a href="https://example.com"/><rect'), 'external href'],
    ['old name', GOOD.replace('<desc>d', '<desc>KubeCanvas'), 'retired'],
    ['missing title', GOOD.replace('<title>t</title>', ''), 'title'],
    ['missing reduced motion', GOOD.replace('prefers-reduced-motion', 'prefers-color-scheme'), 'reduced-motion'],
  ])('rejects %s', (_label, source, fragment) => {
    expect(checkSvg('bad.svg', source).join('\n')).toContain(fragment)
  })
  it('rejects files over the size limit', () => {
    expect(checkSvg('big.svg', GOOD, 61 * 1024).join('\n')).toContain('byte limit')
  })
})

describe('checkAssetDirectory', () => {
  it('requires a light partner for every dark file', () => {
    const dir = makeDir({ 'a-dark.svg': GOOD })
    expect(checkAssetDirectory(dir).errors.join('\n')).toContain('missing -light partner')
  })
  it('passes a complete pair', () => {
    const dir = makeDir({ 'a-dark.svg': GOOD, 'a-light.svg': GOOD })
    expect(checkAssetDirectory(dir)).toEqual({ count: 2, errors: [] })
  })
})
