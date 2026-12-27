// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { cpus, totalmem, type, release, arch } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { chromium } from '@playwright/test'
import { stringify } from 'yaml'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outputArgument = process.argv.indexOf('--output')
const outputPath = outputArgument === -1
  ? join(root, 'test-results', 'performance-latest.json')
  : resolve(root, process.argv[outputArgument + 1])
const assertTargets = process.argv.includes('--assert-targets')
const captureProfile = process.argv.includes('--profile')
const production = process.argv.includes('--production')
const port = 5183
const SETTLE_MS = 1500
const origin = `http://127.0.0.1:${port}`

function makeSource(count) {
  const items = Array.from({ length: count }, (_, index) => ({
    apiVersion: 'v1',
    kind: 'Pod',
    metadata: {
      name: `benchmark-${String(index + 1).padStart(3, '0')}`,
      namespace: 'default',
      labels: { app: 'benchmark' },
    },
    spec: {
      containers: [{
        name: 'app', image: 'nginx:1.27', ports: [{ containerPort: 8080 }],
      }],
    },
  }))
  const lists = Array.from({ length: Math.ceil(count / 100) }, (_, index) => ({
    apiVersion: 'v1', kind: 'List', items: items.slice(index * 100, index * 100 + 100),
  }))
  return lists.map((list) => stringify(list)).join('---\n')
}

async function waitForServer() {
  let lastError
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      const response = await fetch(origin)
      if (response.ok) return
    } catch (error) {
      lastError = error
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 100))
  }
  throw lastError ?? new Error('Vite did not start')
}

async function stopServer(server) {
  if (server.exitCode !== null || server.signalCode !== null) return
  await new Promise((resolveStop) => {
    const timeout = setTimeout(() => {
      server.kill('SIGKILL')
      resolveStop()
    }, 3000)
    server.once('exit', () => {
      clearTimeout(timeout)
      resolveStop()
    })
    server.kill('SIGTERM')
  })
}

async function javascriptAssets() {
  const directory = join(root, 'dist', 'assets')
  const names = (await readdir(directory)).filter((name) => name.endsWith('.js')).sort()
  const html = await readFile(join(root, 'dist', 'index.html'), 'utf8')
  const entry = html.match(/<script[^>]+src="([^"]+\.js)"/)?.[1]
  assert(entry, 'The production HTML must name an entry script')
  const assets = []
  for (const name of names) {
    const source = await readFile(join(directory, name))
    assets.push({
      file: `dist/assets/${name}`,
      bytes: source.byteLength,
      gzipBytes: gzipSync(source, { level: 9 }).byteLength,
      initial: entry.endsWith(`/assets/${name}`),
    })
  }
  assert(assets.some((asset) => asset.initial), 'The entry script must exist in dist/assets')
  return {
    assets,
    totalBytes: assets.reduce((sum, asset) => sum + asset.bytes, 0),
    totalGzipBytes: assets.reduce((sum, asset) => sum + asset.gzipBytes, 0),
    initialBytes: assets.filter((asset) => asset.initial).reduce((sum, asset) => sum + asset.bytes, 0),
    initialGzipBytes: assets.filter((asset) => asset.initial).reduce((sum, asset) => sum + asset.gzipBytes, 0),
  }
}

function summarize(values) {
  const sorted = [...values].sort((a, b) => a - b)
  return {
    runs: values.length,
    medianMs: sorted[Math.floor(sorted.length / 2)],
    p95Ms: sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)],
    maxMs: sorted.at(-1),
    samplesMs: values,
  }
}

const source = makeSource(500)
const bundle = await javascriptAssets()
const server = spawn(process.execPath, [
  join(root, 'node_modules', 'vite', 'bin', 'vite.js'),
  ...(production ? ['preview', '--bypass-lock'] : []),
  '--host', '127.0.0.1', '--port', String(port), '--strictPort',
], { cwd: root, stdio: 'ignore' })
let browser
try {
  await waitForServer()
  browser = await chromium.launch({ headless: true })
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  const appEntry = production
    ? (await readFile(join(root, 'dist', 'index.html'), 'utf8')).match(/<script[^>]+src="([^"]+\.js)"/)?.[1]
    : null
  if (production) assert(appEntry, 'Production index.html must expose an app entry script')
  const modules = production
    ? { core: appEntry, worker: appEntry, store: appEntry }
    : { core: '/src/core/index.ts', worker: '/src/workers/analysisClient.ts', store: '/src/store/workspace.ts' }
  const pageErrors = []
  page.on('pageerror', (error) => pageErrors.push(error.message))
  // A new visitor would be sent to the welcome page.
  await page.addInitScript(() => {
    localStorage.setItem('k8scnvs-welcomed', '1')
    localStorage.setItem('k8scnvs-guide', '{"done":[],"hidden":true}')
  })
  await page.goto(origin)
  await page.locator('.monaco-editor textarea').waitFor()
  await page.waitForFunction(
    () => document.querySelectorAll('.react-flow__node').length === 6 && !document.querySelector('.graph-state'),
  )
  await page.waitForFunction(async ({ modulePath, useGlobal }) => {
    const { useWorkspaceStore } = useGlobal ? globalThis.k8scnvs : await import(modulePath)
    return useWorkspaceStore.getState().schemaStatus === 'ready'
  }, { modulePath: modules.store, useGlobal: production })
  await page.evaluate(() => new Promise((resolveFrame) => {
    requestAnimationFrame(() => requestAnimationFrame(resolveFrame))
  }))

  const analysis = await page.evaluate(async ({ yamlSource, modulePath, useGlobal }) => {
    const { analyzeManifest } = useGlobal ? globalThis.k8scnvs : await import(modulePath)
    const durations = []
    const longTasks = []
    const warmup = analyzeManifest(yamlSource, 'benchmark.yaml')
    if (!warmup.valid || warmup.graph.nodes.length !== 500) {
      throw new Error(`Benchmark analysis expected 500 nodes, received ${warmup.graph.nodes.length}`)
    }
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) longTasks.push(entry.duration)
    })
    observer.observe({ entryTypes: ['longtask'] })
    for (let run = 0; run < 7; run += 1) {
      const start = performance.now()
      const result = analyzeManifest(yamlSource, 'benchmark.yaml')
      durations.push(performance.now() - start)
      if (!result.valid || result.graph.nodes.length !== 500) throw new Error('Benchmark analysis changed size')
      await new Promise((resolveRun) => setTimeout(resolveRun, 0))
    }
    observer.disconnect()
    return { durations, longTasks }
  }, { yamlSource: source, modulePath: modules.core, useGlobal: production })

  const workerAnalysis = await page.evaluate(async ({ yamlSource, modulePath, useGlobal }) => {
    const { AnalysisWorkerClient } = useGlobal ? globalThis.k8scnvs : await import(modulePath)
    const client = new AnalysisWorkerClient()
    const files = [{ fileName: 'benchmark.yaml', source: yamlSource }]
    const durations = []
    const longTasks = []
    const analyze = async () => {
      let analysis
      await client.analyze(files, undefined, false, (value) => { analysis = value })
      return analysis
    }
    const warmup = await analyze()
    if (warmup.graph.nodes.length !== 500) throw new Error('Worker benchmark did not return 500 nodes')
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) longTasks.push(entry.duration)
    })
    observer.observe({ entryTypes: ['longtask'] })
    for (let run = 0; run < 7; run += 1) {
      const start = performance.now()
      const analysis = await analyze()
      durations.push(performance.now() - start)
      if (analysis.graph.nodes.length !== 500) throw new Error('Worker benchmark changed size')
      await new Promise((resolveRun) => setTimeout(resolveRun, 0))
    }
    observer.disconnect()
    client.dispose()
    return { durations, longTasks }
  }, { yamlSource: source, modulePath: modules.worker, useGlobal: production })

  const importStartedAt = await page.evaluate(() => {
    window.__longTasks = []
    window.__longTaskDetails = []
    window.__longTaskObserver = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        window.__longTasks.push(entry.duration)
        window.__longTaskDetails.push({ startTime: entry.startTime, duration: entry.duration, attribution: entry.attribution })
      }
    })
    window.__longTaskObserver.observe({ entryTypes: ['longtask'] })
    return performance.now()
  })
  const renderStarted = Date.now()
  const profiler = captureProfile ? await page.context().newCDPSession(page) : null
  if (profiler) {
    await profiler.send('Profiler.enable')
    await profiler.send('Profiler.start')
  }
  await page.getByLabel('Choose a YAML manifest to import').setInputFiles({
    name: 'benchmark.yaml', mimeType: 'application/yaml', buffer: Buffer.from(source),
  })
  // A diagram this large draws only the cards in view, so completion means that every card has its position.
  await page.waitForFunction(async ({ modulePath, useGlobal }) => {
    const { useWorkspaceStore } = useGlobal ? globalThis.k8scnvs : await import(modulePath)
    const { layout, currentAnalysis } = useWorkspaceStore.getState()
    return currentAnalysis?.graph.nodes.length === 500 && Object.keys(layout).length === 500
      && document.querySelector('.react-flow__node') !== null && !document.querySelector('.graph-state')
  }, { modulePath: modules.store, useGlobal: production }, { timeout: 60000 })
  const wallTimeMs = Date.now() - renderStarted
  // Tasks that follow the layout, such as drawing and saving, count as well.
  await page.waitForTimeout(SETTLE_MS)
  const renderMeasurement = await page.evaluate(() => {
    window.__longTaskObserver.disconnect()
    return { durations: window.__longTasks, details: window.__longTaskDetails }
  })
  const renderLongTasks = renderMeasurement.durations
  const cpuProfile = profiler ? await profiler.send('Profiler.stop') : null
  const drawnCards = await page.locator('.react-flow__node').count()
  assert(drawnCards > 0 && drawnCards <= 500, `Expected some of the 500 cards in view, found ${drawnCards}`)
  assert.deepEqual(pageErrors, [])

  const allLongTasks = [...analysis.longTasks, ...workerAnalysis.longTasks, ...renderLongTasks]
  const result = {
    schemaVersion: 1,
    mode: production ? 'production' : 'development',
    measuredAt: new Date().toISOString(),
    environment: {
      os: `${type()} ${release()} ${arch()}`,
      cpu: cpus()[0]?.model ?? 'unknown',
      logicalCpuCount: cpus().length,
      memoryGiB: Number((totalmem() / 1024 ** 3).toFixed(1)),
      node: process.version,
      browser: `Chromium ${browser.version()}`,
    },
    method: {
      server: production
        ? 'Production build served by Vite preview, fresh headless Chromium page, 1280x900 viewport'
        : 'Vite development server, fresh headless Chromium page, 1280x900 viewport',
      workload: '500 valid core/v1 Pods in five 100-item List documents, exactly 500 graph nodes',
      analysis: 'One warmup plus seven synchronous analyzeManifest runs in the browser, then one warmup plus seven AnalysisWorkerClient round trips without schemas; PerformanceObserver longtask entries collected',
      rendering: `Real file-input import; wait until all 500 nodes have a position and the cards in view are drawn; PerformanceObserver longtask entries collected until ${SETTLE_MS} ms later`,
      bundle: 'Production dist JavaScript measured as raw bytes and zlib gzip level 9; initial scripts identified from dist/index.html',
      note: 'Baseline collection records misses; it does not assert or alter the performance targets.',
    },
    bundle,
    analysis: {
      ...summarize(analysis.durations),
      longTasksOver100Ms: analysis.longTasks.filter((duration) => duration > 100).length,
      maxLongTaskMs: analysis.longTasks.length ? Math.max(...analysis.longTasks) : 0,
    },
    workerAnalysis: {
      ...summarize(workerAnalysis.durations),
      longTasksOver100Ms: workerAnalysis.longTasks.filter((duration) => duration > 100).length,
      maxLongTaskMs: workerAnalysis.longTasks.length ? Math.max(...workerAnalysis.longTasks) : 0,
    },
    importAndLayout: {
      startedAt: importStartedAt,
      wallTimeMs,
      drawnCards,
      longTasksMs: renderLongTasks,
      longTaskDetails: renderMeasurement.details,
      longTasksOver100Ms: renderLongTasks.filter((duration) => duration > 100).length,
      maxLongTaskMs: renderLongTasks.length ? Math.max(...renderLongTasks) : 0,
    },
    allMeasuredLongTasksOver100Ms: allLongTasks.filter((duration) => duration > 100).length,
  }
  await mkdir(dirname(outputPath), { recursive: true })
  await writeFile(outputPath, `${JSON.stringify(result, null, 2)}\n`)
  if (cpuProfile) {
    await writeFile(outputPath.replace(/\.json$/, '-cpu.json'), JSON.stringify(cpuProfile.profile))
  }
  console.log(JSON.stringify({
    output: relative(root, outputPath),
    mode: result.mode,
    environment: result.environment,
    initialGzipBytes: result.bundle.initialGzipBytes,
    totalGzipBytes: result.bundle.totalGzipBytes,
    analysisMedianMs: result.analysis.medianMs,
    analysisMaxMs: result.analysis.maxMs,
    workerAnalysisMedianMs: result.workerAnalysis.medianMs,
    workerAnalysisMaxMs: result.workerAnalysis.maxMs,
    importAndLayoutWallTimeMs: result.importAndLayout.wallTimeMs,
    importAndLayoutMaxLongTaskMs: result.importAndLayout.maxLongTaskMs,
    longTasksOver100Ms: result.allMeasuredLongTasksOver100Ms,
  }, null, 2))
  if (assertTargets) {
    assert(result.analysis.maxMs < 200, `Analysis target missed: ${result.analysis.maxMs} ms (target < 200 ms)`)
    assert(result.workerAnalysis.maxMs < 200, `Worker analysis target missed: ${result.workerAnalysis.maxMs} ms (target < 200 ms)`)
    assert.equal(
      result.allMeasuredLongTasksOver100Ms,
      0,
      `Main-thread target missed: ${result.allMeasuredLongTasksOver100Ms} tasks over 100 ms (target 0)`,
    )
  }
} finally {
  if (browser) await browser.close()
  await stopServer(server)
}
