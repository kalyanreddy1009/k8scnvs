// SPDX-License-Identifier: AGPL-3.0-only
// Shared helpers for the media capture: build, servers, deterministic pages, recorder.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from '@playwright/test'
import { decodePng, downscale, encodeApng } from './apng.mjs'

export const ROOT = resolve(import.meta.dirname, '..', '..')
export const OUT = join(ROOT, 'docs', 'media')
export const PORT = 5191
export const ORIGIN = `http://127.0.0.1:${PORT}`
export const VIEWPORT = { width: 1280, height: 800 }
export const RECORD_WIDTH = 960
const WELCOME_OUT = join(ROOT, 'public', 'welcome')
/** Screens the welcome page shows too, and the names of their pictures there. */
const WELCOME_PICTURES = {
  inspector: 'app-studio',
  'simulation-lab': 'app-simulation',
  'learning-lab': 'app-learning',
  'helm-explorer': 'app-helm',
  'cluster-explorer': 'app-cluster',
}
/** 1600 and 3200 pixels wide. The large one is for screens beyond 4K and for dense displays. */
const WELCOME_SCALES = { '': 1.25, '-large': 2.5 }
const WELCOME_QUALITY = 86
const MIN_FRAME_INTERVAL_MS = 130
const MAX_APNG_BYTES = 4 * 1024 * 1024

const NO_BLINK_CSS = `
  * { caret-color: transparent !important; }
  .monaco-editor .cursors-layer > .cursor { animation: none !important; }
  *, *::before, *::after { scroll-behavior: auto !important; }
`

function newestMtime(path) {
  const info = statSync(path)
  if (!info.isDirectory()) return info.mtimeMs
  let newest = info.mtimeMs
  for (const entry of readdirSync(path)) newest = Math.max(newest, newestMtime(join(path, entry)))
  return newest
}

export function ensureBuild() {
  const index = join(ROOT, 'dist', 'index.html')
  const sources = ['src', 'public', 'welcome', 'index.html', 'package.json', 'vite.config.ts'].map((p) => join(ROOT, p))
  if (existsSync(index) && statSync(index).mtimeMs >= Math.max(...sources.map(newestMtime))) {
    console.log('dist is current; skipping build')
    return
  }
  console.log('building (dist missing or stale)')
  const result = spawnSync('npm run build', { cwd: ROOT, shell: true, stdio: 'inherit' })
  if (result.status !== 0) throw new Error('npm run build failed')
}

async function waitForServer() {
  for (let attempt = 0; attempt < 600; attempt += 1) {
    try {
      if ((await fetch(ORIGIN)).ok) return
    } catch { /* not listening yet */ }
    await sleep(150)
  }
  throw new Error(`Server on ${ORIGIN} did not start`)
}

/** Start a child process that serves the app on PORT; returns a stop function. */
export async function startServer(args) {
  const child = spawn(process.execPath, args, { cwd: ROOT, stdio: 'ignore' })
  child.on('error', (error) => { throw error })
  await waitForServer()
  return async () => {
    child.kill()
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
    await sleep(400)
  }
}

export const startPreview = () => startServer([
  join(ROOT, 'node_modules/vite/bin/vite.js'), 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort',
])
export const startHelperDev = () => startServer([
  join(ROOT, 'scripts/helper-dev.mjs'), '--host', '127.0.0.1', '--port', String(PORT), '--strictPort', '--bypass-lock',
])

export async function launch() {
  return chromium.launch({ headless: true })
}

/** Fresh isolated context and a loaded app in the requested theme. */
export async function openApp(browser, theme) {
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1, reducedMotion: 'no-preference', colorScheme: 'dark' })
  const page = await context.newPage()
  // A new visitor would be sent to the welcome page.
  await page.addInitScript(() => {
    try {
      localStorage.setItem('k8scnvs-welcomed', '1')
      localStorage.setItem('k8scnvs-guide', '{"done":[],"hidden":true}')
    } catch { /* ignore */ }
  })
  await page.goto(ORIGIN)
  await page.addStyleTag({ content: NO_BLINK_CSS })
  await page.locator('.monaco-editor .native-edit-context').waitFor({ state: 'attached' })
  await page.locator('.monaco-editor .view-line').first().click()
  await setTheme(page, theme)
  await page.locator('.react-flow__node').first().waitFor()
  await waitGraphReady(page)
  return { context, page }
}

export async function setTheme(page, theme) {
  const target = page.getByRole('button', { name: `Switch to ${theme} theme` })
  if (await target.isVisible()) await target.click()
  await sleep(300)
}

export async function waitGraphReady(page) {
  await page.locator('.graph-state').waitFor({ state: 'detached', timeout: 15000 })
  await sleep(500)
}

export async function nav(page, label) {
  await page.getByRole('button', { name: label, exact: true }).click()
  await page.mouse.move(640, 2)
  await sleep(500)
}

export async function importFile(page, path) {
  await page.getByLabel('Choose a YAML manifest to import').setInputFiles(path)
  // The old diagram stays until the file is read, so the new tab is the sign that it has been.
  await page.getByRole('tab', { name: basename(path) }).waitFor()
  await waitGraphReady(page)
}

/** The same screen, sharper and smaller to download. Playwright itself cannot write WebP. */
async function welcomePicture(page, name) {
  const session = await page.context().newCDPSession(page)
  for (const [ending, scale] of Object.entries(WELCOME_SCALES)) {
    const { data } = await session.send('Page.captureScreenshot', {
      format: 'webp', quality: WELCOME_QUALITY, clip: { x: 0, y: 0, ...VIEWPORT, scale },
    })
    await writeFile(join(WELCOME_OUT, `${name}${ending}.webp`), Buffer.from(data, 'base64'))
  }
}

export async function shot(page, name) {
  await page.mouse.move(640, 2)
  await sleep(350)
  const buffer = await page.screenshot({ type: 'png' })
  await writeFile(join(OUT, `${name}.png`), buffer)
  if (WELCOME_PICTURES[name]) await welcomePicture(page, WELCOME_PICTURES[name])
  return buffer.length
}

/**
 * Capture frames while `action` runs, then hold the final state for `holdMs`.
 * Frames are screenshotted at roughly 7 fps, downscaled, and written as an APNG.
 */
export async function record(page, name, action, { holdMs = 2000 } = {}) {
  const shots = []
  let running = true
  const loop = (async () => {
    while (running) {
      const started = performance.now()
      try { shots.push({ t: started, png: await page.screenshot({ type: 'png' }) }) } catch { if (running) throw new Error('screenshot failed while recording') }
      const wait = MIN_FRAME_INTERVAL_MS - (performance.now() - started)
      if (wait > 0) await sleep(wait)
    }
  })()
  try {
    await sleep(MIN_FRAME_INTERVAL_MS)
    await action()
    await sleep(holdMs)
  } finally {
    running = false
    await loop.catch(() => {})
  }
  shots.push({ t: performance.now(), png: shots[shots.length - 1].png })
  let frames = shots.slice(0, -1).map((s, i) => {
    const scaled = downscale(decodePng(s.png).rgba, VIEWPORT.width, VIEWPORT.height, RECORD_WIDTH)
    return { ...scaled, delayMs: shots[i + 1].t - s.t }
  })
  let apng = encodeApng(frames, { loops: 0 })
  // Over budget: drop every other frame (merging its time into the previous one) until it fits.
  while (apng.length > MAX_APNG_BYTES && frames.length > 8) {
    frames = frames.reduce((out, frame, i) => {
      if (i % 2 === 1) out[out.length - 1] = { ...out[out.length - 1], delayMs: out[out.length - 1].delayMs + frame.delayMs }
      else out.push(frame)
      return out
    }, [])
    apng = encodeApng(frames, { loops: 0 })
  }
  await writeFile(join(OUT, `${name}.png`), apng)
  console.log(`recorded ${name}: ${frames.length} frames, ${(apng.length / 1024).toFixed(0)} KB`)
}
