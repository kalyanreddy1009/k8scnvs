// SPDX-License-Identifier: AGPL-3.0-only
import { spawnSync } from 'node:child_process'
import { request } from 'node:http'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const IMAGE = 'k8scnvs:ci'
const ORIGIN = 'http://127.0.0.1:8080'
const CREDENTIAL_CANARY = 'container-smoke-not-a-real-credential-7f3c9d'
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const containers = new Set()

function safe(value) {
  return String(value).replaceAll(CREDENTIAL_CANARY, '[redacted smoke credential]')
}

function docker(args, { inherit = false, allowFailure = false } = {}) {
  const result = spawnSync('docker', args, {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: inherit ? 'inherit' : 'pipe',
    timeout: 20 * 60 * 1000,
  })
  if (!allowFailure && (result.error || result.status !== 0)) {
    const detail = safe(result.error?.message || result.stderr || result.stdout || `exit ${result.status}`).trim()
    throw new Error(`Docker command failed: ${detail}`)
  }
  return result
}

function pause(milliseconds) {
  return new Promise((resolveWait) => setTimeout(resolveWait, milliseconds))
}

async function http(path, headers = {}, { method = 'GET', body } = {}) {
  return new Promise((resolveRequest, reject) => {
    const target = path.startsWith('http://') ? path : `${ORIGIN}${path}`
    const call = request(target, { method, headers }, (response) => {
      const chunks = []
      let size = 0
      response.on('data', (chunk) => {
        size += chunk.length
        if (size <= 64 * 1024) chunks.push(chunk)
      })
      response.on('end', () => resolveRequest({
        status: response.statusCode,
        headers: response.headers,
        body: Buffer.concat(chunks).toString('utf8'),
        tooLarge: size > 64 * 1024,
      }))
    })
    call.setTimeout(3000, () => call.destroy(new Error('request timed out')))
    call.on('error', reject)
    call.end(body)
  })
}

async function ready(path = '/healthz', headers = {}) {
  let lastError
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try {
      const response = await http(path, headers)
      if (response.status === 200) return response
      lastError = new Error(`unexpected HTTP ${response.status}`)
    } catch (error) {
      lastError = error
    }
    await pause(250)
  }
  throw new Error(`Container did not become ready: ${safe(lastError?.message || 'unknown error')}`)
}

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

function startContainer(environment = []) {
  const name = `k8scnvs-ci-smoke-${process.pid}-${containers.size + 1}`
  const args = ['run', '--rm', '-d', '--name', name]
  for (const value of environment) args.push('--env', value)
  args.push('-p', '127.0.0.1:8080:8080', IMAGE)
  const result = docker(args)
  containers.add(name)
  return name
}

async function removeContainer(name) {
  if (!containers.has(name)) return
  docker(['rm', '-f', name], { allowFailure: true })
  const remaining = docker(['ps', '-a', '--filter', `name=^/${name}$`, '--format', '{{.Names}}'])
  assert(remaining.stdout.trim() === '', `Container cleanup failed for ${name}.`)
  containers.delete(name)
}

async function checkPairing(path, expectedOrigin) {
  const response = await ready(path, { 'Sec-Fetch-Site': 'same-origin' })
  assert(response.headers['cache-control'] === 'no-store', `${path} did not disable caching.`)
  assert(response.headers['content-type']?.startsWith('application/json'), `${path} was not JSON.`)
  assert(!response.tooLarge, `${path} exceeded the pairing size limit.`)
  const value = JSON.parse(response.body)
  assert(value.origin === expectedOrigin, `${path} returned the wrong origin.`)
  assert(value.url === ORIGIN, `${path} did not return the browser-reachable same-origin URL.`)
  assert(typeof value.sessionToken === 'string' && value.sessionToken.length >= 32, `${path} returned an invalid token.`)
  return value
}

async function checkHelperHealth(pairing) {
  const response = await http(`${pairing.url}/v1/health`, {
    Origin: ORIGIN,
    'Content-Type': 'application/json',
    'X-K8scnvs-Session': pairing.sessionToken,
  }, { method: 'POST', body: JSON.stringify({ version: 1 }) })
  assert(response.status === 200, `Proxied helper health returned HTTP ${response.status}.`)
  assert(response.headers['cache-control'] === 'no-store', 'Proxied helper health lost no-store.')
  assert(response.headers['content-type']?.startsWith('application/json'), 'Proxied helper health lost its content type.')
  assert(JSON.parse(response.body).status === 'ok', 'Proxied helper health did not report ok.')
}

async function checkRejectedCloudPrepare(pairing) {
  const response = await http(`${pairing.url}/v1/cluster/exec/prepare`, {
    Origin: ORIGIN,
    'Content-Type': 'application/json',
    'X-K8scnvs-Session': pairing.sessionToken,
  }, { method: 'POST', body: JSON.stringify({ version: 1, kubeconfig: '' }) })
  assert(response.status === 400, `Proxied cloud prepare returned HTTP ${response.status} instead of rejecting an empty kubeconfig.`)
  assert(response.body.includes('INVALID_KUBECONFIG'), 'Proxied cloud prepare did not preserve the safe validation error.')
  assert(!response.body.includes(pairing.sessionToken), 'Cloud prepare exposed the session token.')
}

async function run() {
  const info = docker(['info', '--format', '{{.ServerVersion}}'], { allowFailure: true })
  if (info.error || info.status !== 0) {
    throw new Error('Docker is unavailable. Start Docker Desktop manually only for this container smoke test, then rerun; no Docker settings or user-management controls will be changed or bypassed.')
  }

  console.log(`Building ${IMAGE} with the pinned base images.`)
  docker(['build', '--tag', IMAGE, '.'], { inherit: true })

  const ordinary = startContainer()
  try {
    await ready()
    const app = await http('/')
    assert(app.status === 200 && app.headers['content-type']?.startsWith('text/html'), 'The static app was not served.')
    assert(app.body.includes('<div id="root"></div>'), 'The static app HTML was not the expected build output.')
    const health = await http('/healthz')
    assert(health.status === 200 && health.headers['cache-control'] === 'no-store', 'Healthz did not return no-store JSON.')
    assert(JSON.parse(health.body).status === 'ok', 'Healthz did not report ok.')
    for (const path of ['/__k8scnvs/helper-session', '/__k8scnvs/cluster-session']) {
      const disabled = await http(path, { 'Sec-Fetch-Site': 'same-origin' })
      assert(disabled.status === 404, `${path} was enabled by default.`)
    }
    const user = docker(['exec', ordinary, 'id', '-u'])
    assert(user.stdout.trim() === '1000', `Expected non-root uid 1000, received ${safe(user.stdout.trim())}.`)
    const configuredUser = docker(['inspect', '--format', '{{.Config.User}}', ordinary])
    assert(configuredUser.stdout.trim() === 'node', 'The image does not configure the node user.')
    console.log('Static app, healthz, default-disabled helpers, and non-root execution passed.')
  } finally {
    await removeContainer(ordinary)
  }

  const render = startContainer(['K8SCNVS_ENABLE_RENDER_HELPER=1'])
  try {
    await ready()
    const pairing = await checkPairing('/__k8scnvs/helper-session', ORIGIN)
    await checkHelperHealth(pairing)
    const wrongMethod = await http('/v1/health')
    assert(wrongMethod.status === 405, 'The proxy accepted a non-POST helper route.')
    const unknown = await http('/v1/not-a-route', {}, { method: 'POST', body: '{}' })
    assert(unknown.status === 404, 'The proxy accepted an unknown helper route.')
    console.log('Render-helper-only same-origin pairing and real proxied health passed.')
  } finally {
    await removeContainer(render)
  }

  const cluster = startContainer([
    'K8SCNVS_ENABLE_CLUSTER_HELPER=1',
    'K8SCNVS_AI_PROVIDER=openai',
    'K8SCNVS_AI_MODEL=container-smoke',
    `K8SCNVS_AI_API_KEY=${CREDENTIAL_CANARY}`,
  ])
  try {
    await ready()
    const pairing = await checkPairing('/__k8scnvs/cluster-session', ORIGIN)
    await checkHelperHealth(pairing)
    await checkRejectedCloudPrepare(pairing)
    console.log('Cluster-only same-origin pairing, real proxied health, and rejected cloud prepare passed.')
  } finally {
    await removeContainer(cluster)
  }

  const enabled = startContainer([
    'K8SCNVS_ENABLE_RENDER_HELPER=1',
    'K8SCNVS_ENABLE_CLUSTER_HELPER=1',
    'K8SCNVS_AI_PROVIDER=openai',
    'K8SCNVS_AI_MODEL=container-smoke',
    `K8SCNVS_AI_API_KEY=${CREDENTIAL_CANARY}`,
  ])
  try {
    await ready()
    const pairings = [
      await checkPairing('/__k8scnvs/helper-session', ORIGIN),
      await checkPairing('/__k8scnvs/cluster-session', ORIGIN),
    ]
    for (const pairing of pairings) await checkHelperHealth(pairing)
    const forbidden = await http('/__k8scnvs/helper-session', {
      Host: 'localhost:8080',
      'Sec-Fetch-Site': 'same-origin',
    })
    assert(forbidden.status === 403, 'Pairing accepted a non-loopback Host header.')
    const logs = docker(['logs', enabled])
    const output = `${logs.stdout}${logs.stderr}`
    assert(!output.includes(CREDENTIAL_CANARY), 'Container logs exposed the credential canary.')
    for (const pairing of pairings) assert(!output.includes(pairing.sessionToken), 'Container logs exposed a session token.')
    console.log('Dual-helper pairing, both real health routes, loopback checks, and credential-safe logs passed.')
  } finally {
    await removeContainer(enabled)
  }
  console.log('Container smoke passed; all four smoke containers were removed. The local image was not pushed.')
}

try {
  await run()
} catch (error) {
  console.error(`Container smoke failed: ${safe(error?.message || error)}`)
  process.exitCode = 1
} finally {
  for (const name of [...containers]) {
    try {
      await removeContainer(name)
    } catch (error) {
      console.error(safe(error?.message || error))
      process.exitCode = 1
    }
  }
}
