import { spawn } from 'node:child_process'
import { createHash, timingSafeEqual } from 'node:crypto'
import { once } from 'node:events'
import { createReadStream } from 'node:fs'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { createServer, request as openRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const PORT = 8080
const HOST = '0.0.0.0'
const ORIGIN = 'http://127.0.0.1:8080'
const EXPECTED_HOST = '127.0.0.1:8080'
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DIST = resolve(ROOT, 'dist')
const MIME = new Map(Object.entries({
  '.css': 'text/css; charset=utf-8',
  '.gif': 'image/gif',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}))

const PROXY_ROUTES = new Map([
  ['/v1/render/helm', 'm5'],
  ['/v1/render/kustomize', 'm5'],
  ['/v1/jobs/status', 'm5'],
  ['/v1/jobs/cancel', 'm5'],
  ['/v1/cluster/contexts', 'cluster'],
  ['/v1/cluster/exec/prepare', 'cluster'],
  ['/v1/cluster/snapshot', 'cluster'],
  ['/v1/cluster/watch', 'cluster'],
  ['/v1/cluster/disconnect', 'cluster'],
  ['/v1/telemetry/providers', 'cluster'],
  ['/v1/telemetry/query', 'cluster'],
  ['/v1/ai/status', 'cluster'],
  ['/v1/ai/complete', 'cluster'],
])
const HOP_HEADERS = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade'])
const children = []
const helpers = new Map()
const proxies = new Set()
let temporary
let stopping = false

function json(response, status, value, head = false) {
  const body = Buffer.from(JSON.stringify(value))
  response.writeHead(status, {
    'Cache-Control': 'no-store',
    'Content-Length': body.length,
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
  })
  response.end(head ? undefined : body)
}

function stopped(child) {
  return child.exitCode !== null || child.signalCode !== null
}

async function stop(code = 0) {
  if (stopping) return
  stopping = true
  if (server.listening) server.close()
  server.closeAllConnections()
  for (const proxy of proxies) proxy.destroy()
  const exits = children.map((child) => stopped(child) ? Promise.resolve() : once(child, 'close'))
  for (const child of children) {
    if (!stopped(child)) child.kill('SIGTERM')
  }
  const force = setTimeout(() => {
    for (const child of children) {
      if (!stopped(child)) child.kill('SIGKILL')
    }
  }, 5000)
  force.unref()
  await Promise.all(exits)
  clearTimeout(force)
  if (temporary) await rm(temporary, { recursive: true, force: true })
  process.exitCode = code
}

function startHelper(kind, binary, sessionFile, extraArgs = [], env = {}) {
  const child = spawn(resolve(ROOT, 'helpers', binary), [
    '--origin', ORIGIN,
    '--session-file', sessionFile,
    ...extraArgs,
  ], { env, stdio: 'ignore' })
  children.push(child)
  child.once('error', () => {
    if (!stopping) {
      console.error('An optional helper could not be started.')
      void stop(1)
    }
  })
  child.once('close', () => {
    if (!stopping) {
      console.error('An optional helper stopped unexpectedly.')
      void stop(1)
    }
  })
  helpers.set(kind, { sessionFile })
}

if (process.env.KUBECANVAS_ENABLE_M5_HELPER === '1' || process.env.KUBECANVAS_ENABLE_CLUSTER_HELPER === '1') {
  temporary = await mkdtemp(resolve(tmpdir(), 'kubecanvas-'))
}
if (process.env.KUBECANVAS_ENABLE_M5_HELPER === '1') {
  startHelper('m5', 'kubecanvas-helper', resolve(temporary, 'm5-session.json'))
}
if (process.env.KUBECANVAS_ENABLE_CLUSTER_HELPER === '1') {
  const telemetry = []
  for (const [name, flag] of [
    ['KUBECANVAS_PROMETHEUS_URL', '--telemetry-prometheus-url'],
    ['KUBECANVAS_OTEL_URL', '--telemetry-opentelemetry-url'],
  ]) {
    if (process.env[name]) telemetry.push(flag, process.env[name])
  }
  const env = {}
  for (const name of ['KUBECANVAS_AI_PROVIDER', 'KUBECANVAS_AI_MODEL', 'KUBECANVAS_AI_API_KEY']) {
    if (process.env[name]) env[name] = process.env[name]
  }
  startHelper('cluster', 'kubecanvas-cluster-helper', resolve(temporary, 'cluster-session.json'), telemetry, env)
}

async function privatePairing(helper) {
  const raw = await readFile(helper.sessionFile, 'utf8')
  if (raw.length > 4096) throw new Error('invalid session')
  const value = JSON.parse(raw)
  if (value.origin !== ORIGIN || typeof value.url !== 'string' ||
    !/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(value.url) ||
    typeof value.sessionToken !== 'string' || value.sessionToken.length < 32 || value.sessionToken.length > 128) {
    throw new Error('invalid session')
  }
  const target = new URL(value.url)
  const port = Number(target.port)
  if (port < 1 || port > 65535) throw new Error('invalid session')
  return { target, sessionToken: value.sessionToken }
}

function tokenMatches(session, token) {
  if (typeof token !== 'string') return false
  const expected = createHash('sha256').update(session.sessionToken).digest()
  const provided = createHash('sha256').update(token).digest()
  return timingSafeEqual(expected, provided)
}

// Fetch Metadata is not OS-principal authentication. Optional helpers require one trusted OS user per network namespace.
async function pairing(request, response, helper, unavailableCode) {
  if (!helper) {
    json(response, 404, { error: { code: unavailableCode, message: 'Helper pairing is unavailable.', retryable: true } })
    return
  }
  if (request.method !== 'GET' || request.headers.host !== EXPECTED_HOST || request.headers['sec-fetch-site'] !== 'same-origin') {
    json(response, 403, { error: { code: 'PAIRING_FORBIDDEN', message: 'Helper pairing is unavailable.', retryable: true } })
    return
  }
  try {
    const session = await privatePairing(helper)
    json(response, 200, { origin: ORIGIN, url: ORIGIN, sessionToken: session.sessionToken })
  } catch {
    json(response, 503, { error: { code: unavailableCode, message: 'Helper pairing is unavailable.', retryable: true } })
  }
}

async function proxyRoute(path, token) {
  let kind = path === '/v1/health' ? (helpers.has('m5') ? 'm5' : 'cluster') : PROXY_ROUTES.get(path)
  let helper = helpers.get(kind)
  if (!helper) return undefined
  let session = await privatePairing(helper)
  if (path === '/v1/health' && kind === 'm5' && helpers.has('cluster') && !tokenMatches(session, token)) {
    const cluster = helpers.get('cluster')
    const clusterSession = await privatePairing(cluster)
    if (tokenMatches(clusterSession, token)) {
      kind = 'cluster'
      helper = cluster
      session = clusterSession
    }
  }
  return { kind, target: session.target }
}

async function proxy(request, response, path) {
  let route
  try {
    route = await proxyRoute(path, request.headers['x-kubecanvas-session'])
  } catch {
    json(response, 503, { error: { code: 'HELPER_UNAVAILABLE', message: 'Helper is unavailable.', retryable: true } })
    return
  }
  if (!route) {
    json(response, 404, { error: { code: 'NOT_FOUND', message: 'Not found.' } })
    return
  }
  const headers = { ...request.headers, host: route.target.host }
  for (const name of HOP_HEADERS) delete headers[name]
  const upstream = openRequest({
    protocol: route.target.protocol,
    hostname: route.target.hostname,
    port: route.target.port,
    method: 'POST',
    path,
    headers,
    agent: false,
  })
  proxies.add(upstream)
  upstream.once('close', () => proxies.delete(upstream))
  upstream.once('response', (helperResponse) => {
    const responseHeaders = {}
    for (const [name, value] of Object.entries(helperResponse.headers)) {
      if (!HOP_HEADERS.has(name)) responseHeaders[name] = value
    }
    response.writeHead(helperResponse.statusCode ?? 502, responseHeaders)
    response.flushHeaders()
    helperResponse.once('aborted', () => response.destroy())
    helperResponse.once('error', () => response.destroy())
    helperResponse.pipe(response)
  })
  upstream.once('error', () => {
    if (!response.headersSent) json(response, 502, { error: { code: 'HELPER_UNAVAILABLE', message: 'Helper is unavailable.', retryable: true } })
    else response.destroy()
  })
  const cancel = () => {
    if (!response.writableEnded) upstream.destroy()
  }
  request.once('aborted', cancel)
  request.once('error', cancel)
  response.once('close', cancel)
  if (request.destroyed || response.destroyed) upstream.destroy()
  else request.pipe(upstream)
}

async function staticFile(request, response, pathname) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD', 'X-Content-Type-Options': 'nosniff' })
    response.end()
    return
  }
  let decoded
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    json(response, 400, { error: { code: 'BAD_PATH', message: 'The requested path is invalid.' } }, request.method === 'HEAD')
    return
  }
  if (decoded.includes('\0') || decoded.includes('\\')) {
    json(response, 404, { error: { code: 'NOT_FOUND', message: 'Not found.' } }, request.method === 'HEAD')
    return
  }
  let filename = resolve(DIST, `.${decoded}`)
  if (filename !== DIST && !filename.startsWith(`${DIST}${sep}`)) {
    json(response, 404, { error: { code: 'NOT_FOUND', message: 'Not found.' } }, request.method === 'HEAD')
    return
  }
  let info = await stat(filename).catch(() => undefined)
  if (info?.isDirectory()) {
    filename = resolve(filename, 'index.html')
    info = await stat(filename).catch(() => undefined)
  }
  if (!info?.isFile()) {
    if (extname(decoded)) {
      json(response, 404, { error: { code: 'NOT_FOUND', message: 'Not found.' } }, request.method === 'HEAD')
      return
    }
    filename = resolve(DIST, 'index.html')
    info = await stat(filename).catch(() => undefined)
  }
  if (!info?.isFile()) {
    json(response, 503, { error: { code: 'APP_UNAVAILABLE', message: 'The application is unavailable.' } }, request.method === 'HEAD')
    return
  }
  response.writeHead(200, {
    'Cache-Control': filename.endsWith('index.html') ? 'no-cache' : 'public, max-age=3600',
    'Content-Length': info.size,
    'Content-Type': MIME.get(extname(filename)) ?? 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
  })
  if (request.method === 'HEAD') {
    response.end()
    return
  }
  const stream = createReadStream(filename)
  stream.on('error', () => response.destroy())
  stream.pipe(response)
}

const server = createServer((request, response) => {
  void (async () => {
    const url = new URL(request.url ?? '/', ORIGIN)
    if (url.pathname === '/healthz') {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        json(response, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'Method not allowed.' } })
      } else {
        json(response, 200, { status: 'ok' }, request.method === 'HEAD')
      }
      return
    }
    if (url.pathname === '/__kubecanvas/helper-session') {
      await pairing(request, response, helpers.get('m5'), 'HELPER_UNAVAILABLE')
      return
    }
    if (url.pathname === '/__kubecanvas/cluster-session') {
      await pairing(request, response, helpers.get('cluster'), 'CLUSTER_UNAVAILABLE')
      return
    }
    if (url.pathname.startsWith('/v1/')) {
      if (request.method !== 'POST') {
        json(response, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'Only POST is allowed.' } })
        return
      }
      if (url.search || request.headers.host !== EXPECTED_HOST) {
        json(response, 403, { error: { code: 'FORBIDDEN', message: 'The proxy request is forbidden.' } })
        return
      }
      await proxy(request, response, url.pathname)
      return
    }
    await staticFile(request, response, url.pathname)
  })().catch(() => {
    if (!response.headersSent) json(response, 500, { error: { code: 'INTERNAL_ERROR', message: 'The request could not be completed.' } })
    else response.destroy()
  })
})
server.on('error', () => {
  console.error('KubeCanvas server failed to start.')
  void stop(1)
})
process.on('SIGINT', () => void stop(0))
process.on('SIGTERM', () => void stop(0))
server.listen(PORT, HOST, () => console.log(`KubeCanvas listening on ${ORIGIN}`))
