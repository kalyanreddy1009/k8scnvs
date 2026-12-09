// SPDX-License-Identifier: AGPL-3.0-only
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const args = process.argv.slice(2)
function argument(name, fallback) {
  const inline = args.find((value) => value.startsWith(`${name}=`))
  if (inline) return inline.slice(name.length + 1)
  const index = args.indexOf(name)
  return index >= 0 ? args[index + 1] : fallback
}
const host = argument('--host', '127.0.0.1')
const port = argument('--port', '5173')
if (host !== '127.0.0.1' || !/^\d+$/.test(port)) {
  throw new Error('The M6 cluster launcher requires --host 127.0.0.1 and a numeric port.')
}

const origin = `http://${host}:${port}`
const temporary = mkdtempSync(join(tmpdir(), 'k8scnvs-cluster-'))
const sessionFile = join(temporary, 'session.json')
const helperBinary = join(temporary, process.platform === 'win32' ? 'k8scnvs-cluster-helper.exe' : 'k8scnvs-cluster-helper')
let helper
let vite
let stopping = false

function cleanup() {
  if (helper && helper.exitCode === null) helper.kill()
  if (vite && vite.exitCode === null) vite.kill()
  rmSync(temporary, { recursive: true, force: true })
}
function stop(code = 0) {
  if (stopping) return
  stopping = true
  cleanup()
  process.exit(code)
}
process.on('SIGINT', () => stop(0))
process.on('SIGTERM', () => stop(0))
process.on('exit', () => {
  if (!stopping) cleanup()
})

const built = spawnSync('go', ['build', '-o', helperBinary, './cmd/k8scnvs-cluster-helper'], {
  cwd: resolve('helper'),
  stdio: 'inherit',
})
if (built.status !== 0) stop(built.status ?? 1)

const helperArgs = ['--origin', origin, '--session-file', sessionFile]
for (const [environmentName, flag] of [
  ['K8SCNVS_PROMETHEUS_URL', '--telemetry-prometheus-url'],
  ['K8SCNVS_OTEL_URL', '--telemetry-opentelemetry-url'],
]) {
  const destination = process.env[environmentName]
  if (destination) helperArgs.push(flag, destination)
}

helper = spawn(helperBinary, helperArgs, { stdio: 'inherit' })
helper.on('error', () => stop(1))
helper.on('exit', (code) => {
  if (!stopping) stop(code ?? 1)
})

for (let attempt = 0; attempt < 400 && !existsSync(sessionFile); attempt += 1) {
  await new Promise((resolveWait) => setTimeout(resolveWait, 25))
}
if (!existsSync(sessionFile)) stop(1)

vite = spawn(process.execPath, [resolve('node_modules/vite/bin/vite.js'), ...args], {
  env: {
    ...process.env,
    K8SCNVS_CLUSTER_SESSION_FILE: sessionFile,
    K8SCNVS_CLUSTER_ORIGIN: origin,
  },
  stdio: 'inherit',
})
vite.on('error', () => stop(1))
vite.on('exit', (code) => stop(code ?? 0))
