// SPDX-License-Identifier: AGPL-3.0-only
import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { stopProcessTree } from '../e2e-cluster/process'

const appOrigin = 'http://127.0.0.1:5176'
const labels = 'source="web",destination="kubernetes",namespace="default"'

interface ProcessExit {
  code: number | null
  signal: NodeJS.Signals | null
  error?: Error
}

interface ManagedProcess {
  name: string
  child: ChildProcess
  exited: Promise<ProcessExit>
  exit?: ProcessExit
  output: () => string
}

export function prepareGoPath(): void {
  if (process.platform !== 'win32') return
  const goBin = join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Go', 'bin')
  if (existsSync(join(goBin, 'go.exe')) && !process.env.PATH?.split(delimiter).includes(goBin)) {
    process.env.PATH = `${goBin}${delimiter}${process.env.PATH ?? ''}`
  }
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolveWait) => setTimeout(resolveWait, milliseconds))
}

function startProcess(name: string, command: string, args: string[], options: {
  cwd?: string
  env?: NodeJS.ProcessEnv
} = {}): ManagedProcess {
  const child = spawn(command, args, {
    cwd: options.cwd,
    env: options.env ?? process.env,
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  let output = ''
  const append = (chunk: Buffer) => {
    output = `${output}${chunk.toString('utf8')}`.slice(-64 * 1024)
  }
  child.stdout?.on('data', append)
  child.stderr?.on('data', append)
  let spawnError: Error | undefined
  const managed: ManagedProcess = {
    name,
    child,
    exited: new Promise<ProcessExit>(() => {}),
    output: () => output.trim(),
  }
  child.once('error', (error) => {
    spawnError = error
    if (!child.pid) {
      managed.exit = { code: null, signal: null, error }
    }
  })
  managed.exited = new Promise<ProcessExit>((resolveExit) => {
    child.once('error', (error) => {
      if (!child.pid) resolveExit({ code: null, signal: null, error })
    })
    child.once('exit', (code, signal) => resolveExit({ code, signal, error: spawnError }))
  }).then((result) => {
    managed.exit = result
    return result
  })
  return managed
}

function terminateProcess(managed: ManagedProcess, force = false): void {
  const pid = managed.child.pid
  if (managed.exit || !pid) return
  if (process.platform === 'win32') {
    stopProcessTree(managed.child)
    return
  }
  try {
    process.kill(-pid, force ? 'SIGKILL' : 'SIGTERM')
  } catch {
    managed.child.kill(force ? 'SIGKILL' : 'SIGTERM')
  }
}

async function waitForExit(managed: ManagedProcess, milliseconds: number): Promise<boolean> {
  if (managed.exit) return true
  return new Promise((resolveWait) => {
    const timer = setTimeout(() => resolveWait(false), milliseconds)
    void managed.exited.then(() => {
      clearTimeout(timer)
      resolveWait(true)
    })
  })
}

async function freeLoopbackPort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolveListen, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolveListen())
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Could not allocate a loopback telemetry port')
  await new Promise<void>((resolveClose, reject) => server.close((error) => error ? reject(error) : resolveClose()))
  return address.port
}

function safeProcessFailure(managed: ManagedProcess): string {
  const output = managed.output()
  return `${managed.name} exited before readiness (${managed.exit?.error?.message ?? `code ${managed.exit?.code}`})${output ? `: ${output}` : ''}`
}

async function waitHTTPReady(endpoint: string, processUnderTest: ManagedProcess, timeout = 30_000): Promise<void> {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (processUnderTest.exit) throw new Error(safeProcessFailure(processUnderTest))
    try {
      const response = await fetch(endpoint, { signal: AbortSignal.timeout(750) })
      await response.body?.cancel()
      if (response.ok) return
    } catch {
      // The real listener is still starting.
    }
    await delay(200)
  }
  throw new Error(`${processUnderTest.name} did not become ready at ${endpoint}; safe output: ${processUnderTest.output()}`)
}

async function waitReadyFile(path: string, processUnderTest: ManagedProcess): Promise<void> {
  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    if (processUnderTest.exit) throw new Error(safeProcessFailure(processUnderTest))
    try {
      const parsed = JSON.parse(await readFile(path, 'utf8')) as { directOrigin?: unknown }
      if (typeof parsed.directOrigin === 'string' && parsed.directOrigin.startsWith('http://127.0.0.1:')) return
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' && error instanceof SyntaxError === false) throw error
    }
    await delay(200)
  }
  throw new Error('The real telemetry emitter did not complete its initial OTLP export')
}

function pinnedTool(name: 'prometheus' | 'otelcol', version: string): string {
  const executable = process.platform === 'win32' ? `${name}.exe` : name
  const architecture = process.arch === 'x64' ? 'amd64' : process.arch
  const platform = process.platform === 'win32' ? 'windows' : process.platform
  const root = resolve('tools', 'test')
  const candidates = [
    join(root, executable),
    join(root, name, executable),
    join(root, name, `${name}-${version}.${platform}-${architecture}`, executable),
  ]
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue
    const checked = spawnSync(candidate, ['--version'], { encoding: 'utf8', timeout: 10_000, maxBuffer: 64 * 1024 })
    const versionOutput = `${checked.stdout ?? ''}${checked.stderr ?? ''}`.trim()
    if (checked.status !== 0 || !versionOutput.includes(version)) {
      throw new Error(`Pinned ${name} ${version} is unavailable; safe tool output: ${versionOutput}`)
    }
    return candidate
  }
  throw new Error(`Pinned ${name} ${version} was not found under tools/test; run node scripts/install-test-tools.mjs`)
}

interface RealSeriesEvidence {
  series: number
  points: number
  latest: number
}

interface PrometheusSample {
  metric?: Record<string, string>
  value?: [number, string]
  values?: Array<[number, string]>
}

async function waitRealSeries(
  prometheusOrigin: string,
  query: string,
  ranged: boolean,
  processUnderTest: ManagedProcess,
  expectedMetric?: string,
): Promise<RealSeriesEvidence> {
  const deadline = Date.now() + 45_000
  while (Date.now() < deadline) {
    if (processUnderTest.exit) throw new Error(safeProcessFailure(processUnderTest))
    try {
      const now = Date.now()
      const endpoint = new URL(`${prometheusOrigin}/api/v1/${ranged ? 'query_range' : 'query'}`)
      endpoint.searchParams.set('query', query)
      if (ranged) {
        endpoint.searchParams.set('start', ((now - 60_000) / 1000).toFixed(3))
        endpoint.searchParams.set('end', (now / 1000).toFixed(3))
        endpoint.searchParams.set('step', '15s')
      }
      const response = await fetch(endpoint, { signal: AbortSignal.timeout(2_000) })
      if (response.ok) {
        const body = await response.json() as {
          status?: string
          data?: { resultType?: string; result?: PrometheusSample[] }
        }
        const samples = body.data?.result ?? []
        const matching = samples.filter((sample) =>
          body.status === 'success' &&
          body.data?.resultType === (ranged ? 'matrix' : 'vector') &&
          sample.metric?.source === 'web' &&
          sample.metric.destination === 'kubernetes' &&
          sample.metric.namespace === 'default' &&
          (!expectedMetric || sample.metric.__name__ === expectedMetric),
        )
        let points = 0
        let latest = 0
        for (const sample of matching) {
          const values = ranged ? sample.values ?? [] : sample.value ? [sample.value] : []
          points += values.length
          latest = Number(values.at(-1)?.[1])
        }
        if (matching.length > 0 && points > 0 && Number.isFinite(latest) && latest > 0) {
          return { series: matching.length, points, latest }
        }
      } else {
        await response.body?.cancel()
      }
    } catch {
      // A real scrape/export has not arrived yet.
    }
    await delay(250)
  }
  throw new Error(`Real telemetry did not arrive for ${expectedMetric ?? 'rate query'}; no mock response was substituted`)
}

export async function startTelemetryLifecycle(): Promise<() => Promise<void>> {
  prepareGoPath()
  const processes: ManagedProcess[] = []
  const directory = await mkdtemp(join(tmpdir(), 'k8scnvs-telemetry-'))
  const environmentNames = ['K8SCNVS_PROMETHEUS_URL', 'K8SCNVS_OTEL_URL', 'K8SCNVS_TEST_PROMETHEUS_ORIGIN'] as const
  const previousEnvironment = new Map<string, string | undefined>(environmentNames.map((name) => [name, process.env[name]]))
  let cleaning: Promise<void> | null = null

  const killAll = () => {
    for (const managed of [...processes].reverse()) terminateProcess(managed)
  }
  const cleanup = () => {
    if (cleaning) return cleaning
    cleaning = (async () => {
      process.off('SIGINT', onSignal)
      process.off('SIGTERM', onSignal)
      process.off('exit', killAll)
      killAll()
      for (const managed of [...processes].reverse()) {
        if (!await waitForExit(managed, 5_000)) {
          terminateProcess(managed, true)
          await waitForExit(managed, 2_000)
        }
      }
      for (const [name, value] of previousEnvironment) {
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
      }
      await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    })()
    return cleaning
  }
  const onSignal = () => { void cleanup() }
  process.once('SIGINT', onSignal)
  process.once('SIGTERM', onSignal)
  process.once('exit', killAll)

  try {
    const prometheusBinary = pinnedTool('prometheus', '3.16.0')
    const collectorBinary = pinnedTool('otelcol', '0.166.0')
    const [prometheusPort, collectorPort, otlpPort, directPort] = await Promise.all([
      freeLoopbackPort(), freeLoopbackPort(), freeLoopbackPort(), freeLoopbackPort(),
    ])
    const collectorConfigPath = join(directory, 'collector.yaml')
    await writeFile(collectorConfigPath, `receivers:
  otlp:
    protocols:
      http:
        endpoint: 127.0.0.1:${otlpPort}
exporters:
  prometheus:
    endpoint: 127.0.0.1:${collectorPort}
    send_timestamps: true
service:
  telemetry:
    logs:
      level: error
    metrics:
      level: none
  pipelines:
    metrics:
      receivers: [otlp]
      exporters: [prometheus]
`, { mode: 0o600 })
    const collector = startProcess('otelcol 0.166.0', collectorBinary, [`--config=${collectorConfigPath}`])
    processes.push(collector)
    await waitHTTPReady(`http://127.0.0.1:${collectorPort}/metrics`, collector)

    const emitter = startProcess('telemetry fixture', 'go', [
      'run', './cmd/telemetry-fixture',
      '--direct-address', `127.0.0.1:${directPort}`,
      '--otlp-endpoint', `127.0.0.1:${otlpPort}`,
      '--ready-file', join(directory, 'emitter-ready.json'),
    ], { cwd: resolve('helper') })
    processes.push(emitter)
    await waitReadyFile(join(directory, 'emitter-ready.json'), emitter)
    await waitHTTPReady(`http://127.0.0.1:${directPort}/metrics`, emitter)

    const prometheusConfigPath = join(directory, 'prometheus.yaml')
    await writeFile(prometheusConfigPath, `global:
  scrape_interval: 500ms
  evaluation_interval: 1s
scrape_configs:
  - job_name: demo-direct
    scrape_interval: 500ms
    static_configs:
      - targets: ['127.0.0.1:${directPort}']
  - job_name: demo-otel-collector
    scrape_interval: 500ms
    static_configs:
      - targets: ['127.0.0.1:${collectorPort}']
`, { mode: 0o600 })
    const prometheus = startProcess('Prometheus 3.16.0', prometheusBinary, [
      `--config.file=${prometheusConfigPath}`,
      `--storage.tsdb.path=${join(directory, 'prometheus-data')}`,
      `--web.listen-address=127.0.0.1:${prometheusPort}`,
      '--log.level=error',
    ])
    processes.push(prometheus)
    const prometheusOrigin = `http://127.0.0.1:${prometheusPort}`
    await waitHTTPReady(`${prometheusOrigin}/-/ready`, prometheus)

    for (const [metric, query] of [
      ['demo_direct_requests_total', `demo_direct_requests_total{${labels}}`],
      ['demo_direct_request_duration_seconds_bucket', `demo_direct_request_duration_seconds_bucket{${labels},le="0.1"}`],
      ['demo_otel_requests_total', `demo_otel_requests_total{${labels}}`],
      ['demo_otel_request_duration_seconds_bucket', `demo_otel_request_duration_seconds_bucket{${labels},le="0.1"}`],
    ] as const) {
      const evidence = await waitRealSeries(prometheusOrigin, query, false, prometheus, metric)
      console.log(`REAL SERIES metric=${metric} series=${evidence.series} points=${evidence.points} latest=${evidence.latest}`)
    }
    for (const metric of ['demo_direct_requests_total', 'demo_otel_requests_total']) {
      const evidence = await waitRealSeries(prometheusOrigin, `rate(${metric}{${labels}}[60s])`, true, prometheus)
      console.log(`REAL RANGE RATE metric=${metric} series=${evidence.series} points=${evidence.points} latest=${evidence.latest}`)
    }

    process.env.K8SCNVS_PROMETHEUS_URL = prometheusOrigin
    process.env.K8SCNVS_OTEL_URL = prometheusOrigin
    process.env.K8SCNVS_TEST_PROMETHEUS_ORIGIN = prometheusOrigin
    const app = startProcess('cluster dev server', process.execPath, [
      resolve('scripts/cluster-dev.mjs'),
      '--host', '127.0.0.1', '--port', '5176', '--strictPort', '--bypass-lock',
    ], {
      cwd: resolve('.'),
      env: {
        ...process.env,
        K8SCNVS_PROMETHEUS_URL: prometheusOrigin,
        K8SCNVS_OTEL_URL: prometheusOrigin,
      },
    })
    processes.push(app)
    await waitHTTPReady(appOrigin, app, 60_000)
    console.log(`REAL TELEMETRY READY Prometheus=3.16.0 otelcol=0.166.0 app=5176 destination=${prometheusOrigin}`)
    return cleanup
  } catch (error) {
    await cleanup()
    throw error
  }
}
