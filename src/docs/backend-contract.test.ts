import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'

describe('Local helper boundary', () => {
  it('documents the complete contract and implementation status', async () => {
    const document = await readFile('docs/ARCHITECTURE.md', 'utf8')
    for (const required of [
      'Local helper contract and M5 implementation',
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
      'M6 read-only cluster work is implemented in a **separate `kubecanvas-cluster-helper`**',
      'final M7 acceptance is pending',
      'no cluster capability',
    ]) {
      expect(document.toLowerCase()).toContain(required.toLowerCase())
    }
  })
})
