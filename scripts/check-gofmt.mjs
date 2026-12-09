// SPDX-License-Identifier: AGPL-3.0-only
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'

const result = spawnSync('gofmt', ['-l', '.'], {
  cwd: resolve('helper'),
  encoding: 'utf8',
})
if (result.error) throw result.error
process.stdout.write(result.stdout)
process.stderr.write(result.stderr)
if (result.status !== 0) process.exit(result.status ?? 1)
if (result.stdout.trim()) {
  console.error('Go files need formatting. Run gofmt -w on the listed files.')
  process.exit(1)
}
console.log('gofmt check passed')
