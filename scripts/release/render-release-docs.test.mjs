// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { MARKER_NAMES, addRelease, emptyReleases, renderChangelog, renderDockerHub, renderReadme, replaceBlock } from './release-docs.mjs'

const digest = `sha256:${'a'.repeat(64)}`
const readme = `# T\n\n${MARKER_NAMES.map((n) => `<!-- ${n}:START -->\nold\n<!-- ${n}:END -->`).join('\n\n')}\n\nTail\n`

function withReleases(count) {
  let data = emptyReleases()
  for (let i = 1; i <= count; i++) {
    data = addRelease(data, { version: `1.${i}.0`, date: '2026-12-10', digest, commits: [{ subject: `feat: thing ${i}`, body: '' }, { subject: 'fix(ui): bug', body: '' }] })
  }
  return data
}

describe('addRelease', () => {
  it('prepends with highlights and tags', () => {
    const data = withReleases(2)
    expect(data.releases[0].version).toBe('1.2.0')
    expect(data.releases[0].tags).toEqual(['1.2.0', '1.2', '1', 'latest'])
    expect(data.releases[0].highlights.features).toEqual(['thing 2'])
    expect(data.releases[0].highlights.fixes).toEqual(['ui: bug'])
    expect(data.releases[0].commitCount).toBe(2)
  })
  it('rejects duplicates and bad digests', () => {
    const data = withReleases(1)
    expect(() => addRelease(data, { version: '1.1.0', date: '2026-12-10', digest, commits: [] })).toThrow(/already exists/)
    expect(() => addRelease(data, { version: '1.2.0', date: '2026-12-10', digest: 'nope', commits: [] })).toThrow(/digest/)
  })
})

describe('renderReadme', () => {
  it('is idempotent', () => {
    const data = withReleases(3)
    const once = renderReadme(readme, data)
    expect(renderReadme(once, data)).toBe(once)
    expect(once).toContain('Tail')
  })
  it('errors on a missing marker', () => {
    expect(() => replaceBlock('no markers', 'WHATS-NEW', 'x')).toThrow(/Missing marker/)
    expect(() => renderReadme('<!-- WHATS-NEW:START -->\n<!-- WHATS-NEW:END -->', emptyReleases())).toThrow(/Missing marker/)
  })
  it('renders the pending state when there are no releases', () => {
    const out = renderReadme(readme, emptyReleases())
    expect(out.match(/Release pending: v1\.0\.0 will be the first published image/g)?.length).toBeGreaterThanOrEqual(5)
    expect(renderChangelog(emptyReleases())).toContain('Release pending')
  })
  it('caps the version table at 9 rows with the latest marked', () => {
    const out = renderReadme(readme, withReleases(12))
    const table = out.split('<!-- IMAGE-VERSIONS:START -->')[1].split('<!-- IMAGE-VERSIONS:END -->')[0]
    const rows = table.split('\n').filter((line) => line.startsWith('| v') || line.startsWith('| **v'))
    expect(rows).toHaveLength(9)
    expect(rows[0]).toContain('(latest)')
    expect(table).toContain('v1.12.0')
    expect(table).not.toContain('v1.3.0')
  })
  it('shows run commands for the exact version', () => {
    expect(renderReadme(readme, withReleases(1))).toContain('docker run --rm -p 127.0.0.1:8080:8080 docker.io/kalyanreddy1009/k8scnvs:1.1.0')
  })
})

describe('generated documents', () => {
  it('renders Keep a Changelog entries and the Docker Hub description', () => {
    const data = withReleases(1)
    expect(renderChangelog(data)).toContain('## [1.1.0] - 2026-12-10')
    const hub = renderDockerHub(data)
    expect(hub).toContain('AGPL-3.0-only')
    expect(hub).toContain('https://github.com/kalyanreddy1009/k8scnvs')
  })
})

describe('commit subject sanitizing', () => {
  it('strips marker, HTML and link syntax from release highlights', async () => {
    const { buildHighlights, sanitizeHighlight } = await import('./release-docs.mjs')
    const highlights = buildHighlights([{ subject: 'feat: add <!-- RELEASE-HISTORY:END --> [x](http://e) `y`', body: '' }])
    expect(highlights.features).toEqual(['add !-- RELEASE-HISTORY:END -- x(http://e) y'])
    expect(sanitizeHighlight('a   <b>c</b>')).toBe('a bc/b')
  })
})

describe('image version highlights', () => {
  it('summarizes highlight groups in words and omits empty groups', async () => {
    const { summarizeHighlights } = await import('./release-docs.mjs')
    expect(summarizeHighlights({ highlights: { breaking: [], features: ['a', 'b'], fixes: ['c'], performance: [] } })).toBe('2 features · 1 fixes')
    expect(summarizeHighlights({ highlights: { breaking: [], features: [], fixes: [], performance: [] } })).toBe('Maintenance')
  })
})
