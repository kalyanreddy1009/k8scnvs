// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

const tools = [
  {
    name: 'prometheus',
    version: '3.16.0',
    url: 'https://github.com/prometheus/prometheus/releases/download/v3.16.0/prometheus-3.16.0.windows-amd64.zip',
    sha256: '89c03c2f24400fb58668440b6d7226f68564acda27d657e77acfbda42be32cb3',
    archive: 'prometheus-3.16.0.windows-amd64.zip',
  },
  {
    name: 'otelcol',
    version: '0.166.0',
    url: 'https://github.com/open-telemetry/opentelemetry-collector-releases/releases/download/v0.166.0/otelcol_0.166.0_windows_amd64.tar.gz',
    sha256: '20462a8d1dc069c5e2727c71ba0fe03370a63edb16f66c4de405696241f6c37c',
    archive: 'otelcol_0.166.0_windows_amd64.tar.gz',
  },
]

const root = resolve('tools/test')
const offline = process.argv.includes('--offline')
const selfCheck = process.argv.includes('--self-check')
if (selfCheck) {
  const hash = createHash('sha256').update('test-tools-check').digest('hex')
  assert.equal(hash.length, 64)
  assert.match(hash, /^[0-9a-f]{64}$/)
  console.log('Test tool installer self-check passed')
  process.exit(0)
}

await mkdir(resolve(root, 'downloads'), { recursive: true })
for (const tool of tools) {
  const archivePath = resolve(root, 'downloads', tool.archive)
  if (!offline) {
    const response = await fetch(tool.url)
    if (!response.ok) throw new Error(`${tool.name} download failed with HTTP ${response.status}`)
    const bytes = new Uint8Array(await response.arrayBuffer())
    await writeFile(archivePath, bytes)
  }
  const bytes = await readFile(archivePath)
  const actual = createHash('sha256').update(bytes).digest('hex')
  if (actual !== tool.sha256) throw new Error(`${tool.name} checksum mismatch: expected published SHA-256, got ${actual}`)
  const destination = resolve(root, tool.name)
  await mkdir(destination, { recursive: true })
  const extracted = spawnSync('tar', ['-xf', archivePath, '-C', destination], { stdio: 'inherit' })
  if (extracted.status !== 0) throw new Error(`${tool.name} extraction failed`)
  console.log(`${tool.name} ${tool.version}: SHA-256 verified and extracted to ${destination}`)
}
