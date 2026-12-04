import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'

describe('M2 future helper boundary', () => {
  it('documents the complete contract without claiming an implementation', async () => {
    const document = await readFile('docs/ARCHITECTURE.md', 'utf8')
    for (const required of [
      'Future local helper contract (documentation only)',
      '127.0.0.1',
      '::1',
      'Host',
      'Origin',
      'X-KubeCanvas-Session',
      '256-bit',
      'argument allowlist',
      'no shell',
      'timeout',
      'cancellation',
      'process group',
      '0700',
      'symlink',
      'no arbitrary filesystem',
      'not implemented',
      'no cluster capability',
    ]) {
      expect(document.toLowerCase()).toContain(required.toLowerCase())
    }
  })
})
