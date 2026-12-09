// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const roadmap = readFileSync(resolve(process.cwd(), 'docs/ROADMAP.md'), 'utf8')

describe('M1.20 roadmap accuracy', () => {
  it('marks Phase 1 as PARTIAL', () => {
    const phaseOne = roadmap.split('## Phase 1')[1]?.split('## Phase 2')[0] ?? ''
    expect(phaseOne).toContain('PARTIAL')
  })
})
