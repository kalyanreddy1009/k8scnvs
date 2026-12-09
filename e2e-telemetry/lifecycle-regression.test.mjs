// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const source = (path) => readFile(join(root, path), 'utf8')

test('credential-bearing Playwright configs never retain network traces', async () => {
  for (const path of ['playwright.telemetry.config.ts', 'playwright.cluster.config.ts']) {
    const config = await source(path)
    assert.match(config, /trace:\s*'off'/, path)
    assert.doesNotMatch(config, /trace:\s*'(?:on|retain-on-failure|retain-on-first-failure)'/, path)
  }
})

test('telemetry setup tears down envtest when envtest setup itself fails', async () => {
  assert.match(await source('e2e-telemetry/globalSetup.ts'), /try\s*\{[\s\S]*?await envtestSetup\(\)/)
})

test('envtest readiness failures use the existing full teardown', async () => {
  assert.match(
    await source('e2e-cluster/globalSetup.ts'),
    /catch \(error\) \{\s*await globalTeardown\(\)\s*throw error\s*\}/,
  )
})
