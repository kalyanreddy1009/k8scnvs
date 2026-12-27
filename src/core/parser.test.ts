// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { parseManifest } from './parser'

describe('large manifests', () => {
  it('parses a ConfigMap with 50,000 keys in linear time', () => {
    const lines = ['apiVersion: v1', 'kind: ConfigMap', 'metadata:', '  name: large', 'data:']
    for (let index = 0; index < 50000; index += 1) lines.push(`  key-${index}: value-${index}`)
    const started = Date.now()
    const parsed = parseManifest(`${lines.join('\n')}\n`, 'large.yaml')
    const elapsed = Date.now() - started
    expect(elapsed).toBeLessThan(8000)
    expect(parsed.valid).toBe(true)
    expect(parsed.resources).toHaveLength(1)
  })

  it('still reports a duplicate key as a YAML error', () => {
    const parsed = parseManifest('apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: dup\ndata:\n  a: 1\n  a: 2\n', 'dup.yaml')
    expect(parsed.valid).toBe(false)
    expect(parsed.diagnostics.some((diagnostic) => diagnostic.id.startsWith('yaml-error-'))).toBe(true)
  })
})
