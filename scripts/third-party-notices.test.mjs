// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import {
  collectNpmPackages,
  flaggedPackages,
  groupByLicence,
  isAllowed,
  normaliseLicence,
  parseGoRows,
  renderNotices,
} from './third-party-notices.mjs'

const fixtureLock = {
  packages: {
    '': { dependencies: { a: '1.0.0', b: '1.0.0' } },
    'node_modules/a': { version: '1.0.0', dependencies: { c: '2.0.0' } },
    'node_modules/a/node_modules/c': { version: '2.0.0' },
    'node_modules/c': { version: '9.0.0' },
    'node_modules/b': { version: '1.0.0', dev: true, dependencies: { d: '3.0.0' } },
    'node_modules/d': { version: '3.0.0', dev: true },
  },
}

const fixtureManifests = {
  'node_modules/a': { license: 'MIT', repository: { url: 'git+https://github.com/example/a.git' } },
  'node_modules/a/node_modules/c': { license: 'Apache-2.0', repository: 'github:example/c' },
  'node_modules/c': { license: 'GPL-2.0-only' },
}

function readFixtureManifest(key) {
  return fixtureManifests[key]
}

describe('licence normalisation and allow-list', () => {
  it('reads string, object and array licence fields', () => {
    expect(normaliseLicence('MIT')).toBe('MIT')
    expect(normaliseLicence({ type: 'BSD-3-Clause' })).toBe('BSD-3-Clause')
    expect(normaliseLicence([{ type: 'MIT' }, { type: 'Apache-2.0' }])).toBe('MIT OR Apache-2.0')
    expect(normaliseLicence(undefined)).toBe('UNKNOWN')
  })

  it('accepts allow-listed licences and OR expressions with one allowed option', () => {
    expect(isAllowed('Apache-2.0')).toBe(true)
    expect(isAllowed('(MIT OR GPL-2.0-only)')).toBe(true)
    expect(isAllowed('MIT AND GPL-2.0-only')).toBe(false)
  })

  it('rejects licences outside the allow-list and unknown licences', () => {
    expect(isAllowed('GPL-2.0-only')).toBe(false)
    expect(isAllowed('SEE LICENSE IN LICENSE.md')).toBe(false)
    expect(isAllowed('UNKNOWN')).toBe(false)
  })
})

describe('npm production walk', () => {
  it('skips dev packages and resolves nested dependencies before hoisted ones', () => {
    const packages = collectNpmPackages(fixtureLock, readFixtureManifest)
    expect(packages.map((entry) => [entry.name, entry.version])).toEqual([
      ['a', '1.0.0'],
      ['c', '2.0.0'],
    ])
    expect(packages[1]).toMatchObject({ licence: 'Apache-2.0', repository: 'https://github.com/example/c' })
  })

  it('throws when a production dependency cannot be resolved', () => {
    const lock = { packages: { '': { dependencies: { missing: '1.0.0' } } } }
    expect(() => collectNpmPackages(lock, readFixtureManifest)).toThrow(/Cannot resolve missing/)
  })
})

describe('grouping and flagging', () => {
  const packages = [
    { ecosystem: 'npm', name: 'zeta', version: '1.0.0', licence: 'MIT', repository: '-' },
    { ecosystem: 'npm', name: 'alpha', version: '2.0.0', licence: 'MIT', repository: '-' },
    { ecosystem: 'npm', name: 'copy', version: '3.0.0', licence: 'GPL-2.0-only', repository: '-' },
  ]

  it('groups packages by licence with counts, sorted by name', () => {
    const groups = groupByLicence(packages)
    expect(groups.map((group) => [group.licence, group.packages.length])).toEqual([
      ['GPL-2.0-only', 1],
      ['MIT', 2],
    ])
    expect(groups[1].packages.map((entry) => entry.name)).toEqual(['alpha', 'zeta'])
  })

  it('flags only packages whose licence is outside the allow-list', () => {
    expect(flaggedPackages(packages).map((entry) => entry.name)).toEqual(['copy'])
  })

  it('renders the flagged table and per-licence counts into the notices', () => {
    const markdown = renderNotices(packages)
    expect(markdown).toContain('**Flagged: 1 dependency')
    expect(markdown).toContain('| npm | copy | 3.0.0 | GPL-2.0-only |')
    expect(markdown).toContain('### MIT (2)')
  })

  it('reports no flagged dependencies when every licence is allowed', () => {
    expect(renderNotices([packages[0]])).toContain('No dependency licence is outside this allow-list.')
  })
})

describe('Go inventory rows', () => {
  it('parses the table printed by go-dependencies.mjs', () => {
    const table = [
      '| Module | Pinned version / replacement | Role | Licence | Why it is present |',
      '| --- | --- | --- | --- | --- |',
      '| `golang.org/x/sys` | v0.1.0 | Direct | BSD-3-Clause | Native APIs. |',
      '| `example.com/other` | v1.2.3 → v1.2.4 | Transitive | MIT | Transitive. |',
    ].join('\n')
    expect(parseGoRows(table)).toEqual([
      { ecosystem: 'Go', name: 'golang.org/x/sys', version: 'v0.1.0', licence: 'BSD-3-Clause', repository: 'https://golang.org/x/sys' },
      { ecosystem: 'Go', name: 'example.com/other', version: 'v1.2.3 → v1.2.4', licence: 'MIT', repository: 'https://example.com/other' },
    ])
  })
})
