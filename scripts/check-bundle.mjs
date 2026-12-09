// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

const INITIAL_GZIP_LIMIT = 350000
const directory = join('dist', 'assets')
const html = await readFile(join('dist', 'index.html'), 'utf8')
const initial = new Set()
for (const match of html.matchAll(/<script[^>]+src="([^"]+\.js)"/g)) initial.add(match[1])
for (const match of html.matchAll(/<link[^>]+rel="modulepreload"[^>]+href="([^"]+\.js)"/g)) initial.add(match[1])
assert(initial.size > 0, 'No initial scripts found')

const assets = []
for (const path of initial) {
  const file = join('dist', path.replace(/^\/+/, ''))
  const bytes = await readFile(file)
  assets.push({ file, bytes: bytes.byteLength, gzipBytes: gzipSync(bytes, { level: 9 }).byteLength })
}
const gzipBytes = assets.reduce((sum, asset) => sum + asset.gzipBytes, 0)
const emitted = await readdir(directory)
const forbiddenLanguages = emitted.filter((name) => /^(?:typescript|javascript|html|css|json|python|java|cpp|go|rust|sql|markdown)-.*\.js$/.test(name))
const forbiddenWorkers = emitted.filter((name) => /^(?:ts|html|css|json)\.worker-.*\.js$/.test(name))
console.log(JSON.stringify({ initialGzipBytes: gzipBytes, limit: INITIAL_GZIP_LIMIT, assets, forbiddenLanguages, forbiddenWorkers }, null, 2))
assert(forbiddenLanguages.length === 0, `Non-YAML Monaco languages emitted: ${forbiddenLanguages.join(', ')}`)
assert(forbiddenWorkers.length === 0, `Non-editor Monaco workers emitted: ${forbiddenWorkers.join(', ')}`)
assert(gzipBytes < INITIAL_GZIP_LIMIT, `Initial non-Monaco JavaScript is ${gzipBytes} gzip bytes; target < ${INITIAL_GZIP_LIMIT}`)
