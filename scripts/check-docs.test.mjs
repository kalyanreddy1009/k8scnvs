// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { brokenLinks, legacyNameHits, missingSpdx, needsSpdx } from './check-docs.mjs'

describe('check-docs', () => {
  it('requires an SPDX header only on first-party source files', () => {
    expect(needsSpdx('src/App.tsx')).toBe(true)
    expect(needsSpdx('helper/internal/app/server.go')).toBe(true)
    expect(needsSpdx('src/schema/compiled/pod-v1.js')).toBe(false)
    expect(needsSpdx('scripts/release/fixtures/x.mjs')).toBe(false)
    expect(needsSpdx('docs/README.md')).toBe(false)
  })

  it('reports source files whose first lines lack the SPDX identifier', () => {
    const files = { 'src/a.ts': '// SPDX-License-Identifier: AGPL-3.0-only\nexport {}', 'src/b.ts': 'export {}' }
    expect(missingSpdx(Object.keys(files), (file) => files[file])).toEqual(['src/b.ts'])
  })

  it('flags the legacy product name outside the allow-list', () => {
    const files = { 'docs/GUIDE.md': 'Welcome to KubeCanvas', 'WORKLOG.md': 'kubecanvas history', 'docs/m7.json': 'KubeCanvas' }
    expect(legacyNameHits(Object.keys(files), (file) => files[file])).toEqual(['docs/GUIDE.md'])
  })

  it('reports relative links whose target does not exist and ignores URLs and anchors', () => {
    const content = '[ok](TUTORIAL.md) [gone](media/missing.png) [web](https://example.com) [anchor](#top) <img src="assets/a.svg">'
    const separator = process.platform === 'win32' ? '\\' : '/'
    const existing = new Set(['docs/TUTORIAL.md', 'docs/assets/a.svg'].map((path) => path.replaceAll('/', separator)))
    expect(brokenLinks('docs/GUIDE.md', content, (path) => existing.has(path))).toEqual(['docs/GUIDE.md -> media/missing.png'])
  })
})
