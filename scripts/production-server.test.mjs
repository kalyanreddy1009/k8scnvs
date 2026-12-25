// SPDX-License-Identifier: AGPL-3.0-only
import { spawn } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { once } from 'node:events'
import { createServer, get } from 'node:http'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { renderHelperEnabled } from './render-helper-flag.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SERVER = resolve(ROOT, 'scripts', 'production-server.mjs')
const ASSETS = resolve(ROOT, 'dist', 'assets')

const EXPECTED_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "worker-src 'self' blob:",
  "connect-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ')

async function freePort() {
  const probe = createServer()
  probe.listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const { port } = probe.address()
  probe.close()
  await once(probe, 'close')
  return port
}

function fetchPath(port, path) {
  return new Promise((resolveRequest, reject) => {
    get({ host: '127.0.0.1', port, path }, (response) => {
      response.resume()
      response.on('end', () => resolveRequest({ status: response.statusCode, headers: response.headers }))
    }).on('error', reject)
  })
}

function expectSecurityHeaders(headers) {
  expect(headers['content-security-policy']).toBe(EXPECTED_CSP)
  expect(headers['x-frame-options']).toBe('DENY')
  expect(headers['referrer-policy']).toBe('no-referrer')
  expect(headers['x-content-type-options']).toBe('nosniff')
}

async function waitUntilReady(port) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      return await fetchPath(port, '/healthz')
    } catch {
      await new Promise((resolveWait) => setTimeout(resolveWait, 50))
    }
  }
  throw new Error('production server did not start')
}

describe('production server security headers', () => {
  let child
  let port

  beforeAll(async () => {
    port = await freePort()
    child = spawn(process.execPath, [SERVER], {
      env: { PATH: process.env.PATH, K8SCNVS_PORT: String(port), K8SCNVS_BIND_HOST: '127.0.0.1' },
      stdio: 'ignore',
    })
    await waitUntilReady(port)
  })

  afterAll(async () => {
    if (!child || child.exitCode !== null) return
    child.kill('SIGTERM')
    await once(child, 'close')
  })

  it('sends the headers on JSON responses', async () => {
    const health = await fetchPath(port, '/healthz')
    expect(health.status).toBe(200)
    expectSecurityHeaders(health.headers)
    const missing = await fetchPath(port, '/missing.js')
    expect(missing.status).toBe(404)
    expectSecurityHeaders(missing.headers)
  })

  it.skipIf(!existsSync(resolve(ROOT, 'dist', 'index.html')))('sends the headers on / and the SPA fallback', async () => {
    for (const path of ['/', '/some/client/route']) {
      const page = await fetchPath(port, path)
      expect(page.status).toBe(200)
      expect(page.headers['content-type']).toContain('text/html')
      expectSecurityHeaders(page.headers)
    }
  })

  it.skipIf(!existsSync(ASSETS))('sends the headers on a static asset', async () => {
    const asset = readdirSync(ASSETS).find((name) => name.endsWith('.js'))
    const response = await fetchPath(port, `/assets/${asset}`)
    expect(response.status).toBe(200)
    expectSecurityHeaders(response.headers)
  })
})

describe('production server configuration', () => {
  function runWith(env) {
    return new Promise((resolveRun) => {
      const child = spawn(process.execPath, [SERVER], { env: { PATH: process.env.PATH, ...env }, stdio: 'ignore' })
      child.on('close', (code) => resolveRun(code))
    })
  }

  it.each(['localhost', '999.1.1.1', '0.0.0.0/0', 'example.com'])('rejects the invalid bind host %s', async (host) => {
    expect(await runWith({ K8SCNVS_BIND_HOST: host })).toBe(1)
  })

  it('rejects an invalid port', async () => {
    expect(await runWith({ K8SCNVS_PORT: '70000' })).toBe(1)
  })
})

describe('render helper opt-in', () => {
  it('is enabled by the current environment variable', () => {
    expect(renderHelperEnabled({ K8SCNVS_ENABLE_RENDER_HELPER: '1' })).toBe(true)
  })

  it('is still enabled by the legacy environment variable', () => {
    expect(renderHelperEnabled({ K8SCNVS_ENABLE_M5_HELPER: '1' })).toBe(true)
  })

  it('stays disabled unless a variable is set to 1', () => {
    expect(renderHelperEnabled({})).toBe(false)
    expect(renderHelperEnabled({ K8SCNVS_ENABLE_RENDER_HELPER: '0', K8SCNVS_ENABLE_M5_HELPER: 'yes' })).toBe(false)
  })
})
