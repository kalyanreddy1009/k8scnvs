// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { bumpFor, bumpVersion, parseCommit } from './conventional.mjs'
import { planRelease } from './next-version.mjs'

const c = (subject, body = '') => ({ subject, body })

describe('parseCommit', () => {
  it('parses type, scope and description', () => {
    expect(parseCommit('feat(canvas): add zoom', '')).toEqual({ type: 'feat', scope: 'canvas', breaking: false, description: 'add zoom' })
  })
  it('detects the bang and the footer', () => {
    expect(parseCommit('fix!: drop v1 format').breaking).toBe(true)
    expect(parseCommit('fix: x', 'text\n\nBREAKING CHANGE: format changed').breaking).toBe(true)
  })
  it('keeps non-conventional subjects with a null type', () => {
    expect(parseCommit('Update stuff').type).toBeNull()
  })
})

describe('bumpFor', () => {
  it('is major for breaking changes', () => {
    expect(bumpFor([c('feat: a'), c('fix!: b')])).toBe('major')
    expect(bumpFor([c('docs: a', 'BREAKING CHANGE: yes')])).toBe('major')
  })
  it('is minor for feat and patch for fix or perf', () => {
    expect(bumpFor([c('fix: a'), c('feat: b')])).toBe('minor')
    expect(bumpFor([c('fix: a')])).toBe('patch')
    expect(bumpFor([c('perf: a')])).toBe('patch')
  })
  it('is null for non-release types', () => {
    expect(bumpFor(['docs', 'test', 'ci', 'chore', 'refactor', 'style', 'build'].map((t) => c(`${t}: x`)))).toBeNull()
  })
  it('ignores release commits', () => {
    expect(bumpFor([c('chore(release): v1.2.3 [skip ci]', 'BREAKING CHANGE: x')])).toBeNull()
  })
})

describe('versions', () => {
  it('bumps each level', () => {
    expect(bumpVersion('1.2.3', 'major')).toBe('2.0.0')
    expect(bumpVersion('1.2.3', 'minor')).toBe('1.3.0')
    expect(bumpVersion('1.2.3', 'patch')).toBe('1.2.4')
    expect(bumpVersion('1.2.3', null)).toBeNull()
  })
  it('makes the first release 1.0.0 whenever a commit exists', () => {
    expect(planRelease(null, [c('docs: only docs')]).next).toBe('1.0.0')
    expect(planRelease(null, []).next).toBeNull()
  })
  it('plans from the latest tag', () => {
    expect(planRelease('v1.0.0', [c('feat: a')])).toMatchObject({ current: '1.0.0', next: '1.1.0', bump: 'minor' })
    expect(planRelease('v1.0.0', [c('chore(release): v1.0.0 [skip ci]')]).next).toBeNull()
  })
})
