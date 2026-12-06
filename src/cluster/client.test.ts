import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  checkClusterHealth,
  ClusterError,
  disconnectCluster,
  listClusterContexts,
  resetClusterPairingForTests,
  snapshotCluster,
} from './client'

const jobId = '11111111-1111-4111-8111-111111111111'
const sessionToken = '0123456789abcdef0123456789abcdef'
const clusterUrl = 'http://127.0.0.1:43124'
const storageKey = 'kubecanvas-cluster-session-v1'
const kubeconfig = 'virtual-kubeconfig-canary: credential-material'
const context = 'selected-context'
const observedAt = '2026-12-06T12:00:00Z'

function pairingResponse() {
  return { origin: window.location.origin, url: clusterUrl, sessionToken }
}

function observedResource() {
  return {
    id: 'core/ConfigMap/default/demo',
    apiVersion: 'v1',
    kind: 'ConfigMap',
    name: 'demo',
    namespace: 'default',
    uid: '7e3e2e6f-4dd4-4bd4-a59c-82ee12999a90',
    resourceVersion: '17',
    generation: 3,
    observedAt,
    source: 'cluster',
    context,
    raw: {
      apiVersion: 'v1',
      kind: 'ConfigMap',
      metadata: { name: 'demo', namespace: 'default' },
      spec: { actual: 'server-spec' },
      status: { actual: 'server-status' },
      data: { visible: 'actual-server-value' },
    },
  }
}

function snapshotResponse() {
  return {
    jobId,
    status: 'complete',
    resources: [observedResource()],
    warnings: [{ code: 'ACCESS_DENIED', message: 'Some resources were not readable.' }],
    provenance: {
      context,
      serverVersion: 'v1.37.0',
      observedAt,
      collectionStartedAt: '2026-12-06T11:59:59Z',
      collectionCompletedAt: observedAt,
    },
  }
}

function response(body: unknown, status = 200): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function stubFetch(...responses: Response[]) {
  const fetchMock = vi.fn()
  for (const item of responses) fetchMock.mockResolvedValueOnce(item)
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function requestBody(fetchMock: ReturnType<typeof vi.fn>, call: number): unknown {
  const init = fetchMock.mock.calls[call]?.[1] as RequestInit | undefined
  return JSON.parse(String(init?.body))
}

function exposedError(error: unknown): string {
  return `${String(error)}\n${JSON.stringify(error)}`
}

beforeEach(() => {
  resetClusterPairingForTests()
  window.sessionStorage.clear()
  window.localStorage.clear()
  vi.spyOn(window.crypto, 'randomUUID').mockReturnValue(jobId)
})

afterEach(() => {
  vi.useRealTimers()
  resetClusterPairingForTests()
  window.sessionStorage.clear()
  window.localStorage.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('cluster pairing', () => {
  it('does not make helper requests while idle', async () => {
    const fetchMock = stubFetch()

    await Promise.resolve()

    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('fails closed with the stable unavailable error when pairing is missing', async () => {
    const fetchMock = stubFetch(response(`missing ${kubeconfig}`, 404))

    const error = await listClusterContexts(kubeconfig).catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(ClusterError)
    expect(error).toMatchObject({
      code: 'CLUSTER_UNAVAILABLE',
      message: 'Local cluster helper is unavailable. Start KubeCanvas with the cluster helper enabled.',
      retryable: true,
    })
    expect(exposedError(error)).not.toContain(kubeconfig)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith('/__kubecanvas/cluster-session', {
      method: 'GET',
      credentials: 'same-origin',
      signal: expect.any(AbortSignal),
    })
  })

  it.each([
    ['a remote URL', { ...pairingResponse(), url: 'https://127.0.0.1:43124' }],
    ['a non-loopback URL', { ...pairingResponse(), url: 'http://localhost:43124' }],
    ['credentials', { ...pairingResponse(), url: 'http://user@127.0.0.1:43124' }],
    ['a path', { ...pairingResponse(), url: 'http://127.0.0.1:43124/helper' }],
    ['a trailing slash', { ...pairingResponse(), url: 'http://127.0.0.1:43124/' }],
    ['a query', { ...pairingResponse(), url: 'http://127.0.0.1:43124?token=bad' }],
    ['a fragment', { ...pairingResponse(), url: 'http://127.0.0.1:43124#token' }],
    ['no port', { ...pairingResponse(), url: 'http://127.0.0.1' }],
    ['a different origin', { ...pairingResponse(), origin: 'https://example.test' }],
    ['a short token', { ...pairingResponse(), sessionToken: 'too-short' }],
    ['a missing token', { origin: window.location.origin, url: clusterUrl }],
  ])('rejects malformed pairing with %s', async (_name, pairing) => {
    const fetchMock = stubFetch(response(pairing))

    const error = await listClusterContexts(kubeconfig).catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(ClusterError)
    expect(error).toMatchObject({ code: 'CLUSTER_UNAVAILABLE', retryable: true })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('caches only validated pairing in the cluster sessionStorage key', async () => {
    const fetchMock = stubFetch(
      response(pairingResponse()),
      response({ contexts: [{ name: context, cluster: 'cluster', namespace: 'default' }] }),
    )

    await listClusterContexts(kubeconfig)

    expect(JSON.parse(window.sessionStorage.getItem(storageKey) ?? 'null')).toEqual(pairingResponse())
    expect(window.sessionStorage.length).toBe(1)
    expect(window.localStorage.length).toBe(0)
    expect(window.sessionStorage.getItem(storageKey)).not.toContain(kubeconfig)
    expect(fetchMock.mock.calls.every(([url]) => !String(url).includes(sessionToken))).toBe(true)
    expect(fetchMock.mock.calls.every(([url]) => !String(url).includes(kubeconfig))).toBe(true)
  })
})

describe('cluster request envelopes', () => {
  it('sends the exact contexts request and validates its DTO', async () => {
    const contexts = [{ name: context, cluster: 'cluster', namespace: 'default' }]
    const fetchMock = stubFetch(response(pairingResponse()), response({ contexts }))

    await expect(listClusterContexts(kubeconfig)).resolves.toEqual(contexts)

    expect(fetchMock.mock.calls[1]?.[0]).toBe(`${clusterUrl}/v1/cluster/contexts`)
    expect(requestBody(fetchMock, 1)).toEqual({
      version: 1,
      operation: 'cluster.contexts',
      kubeconfig,
    })
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-KubeCanvas-Session': sessionToken,
      },
    })
    expect((fetchMock.mock.calls[1]?.[1] as RequestInit).headers).not.toHaveProperty('Origin')
  })

  it('sends the exact snapshot request, preserves observed raw data, and generates a job ID', async () => {
    const fetchMock = stubFetch(response(pairingResponse()), response(snapshotResponse()))

    const input = { kubeconfig, context, namespace: 'default', url: 'https://attacker.invalid' }
    const result = await snapshotCluster(input)

    expect(window.crypto.randomUUID).toHaveBeenCalledTimes(1)
    expect(result).toEqual(snapshotResponse())
    expect(result.resources[0]?.raw).toMatchObject({
      spec: { actual: 'server-spec' },
      status: { actual: 'server-status' },
    })
    expect(fetchMock.mock.calls[1]?.[0]).toBe(`${clusterUrl}/v1/cluster/snapshot`)
    expect(requestBody(fetchMock, 1)).toEqual({
      version: 1,
      jobId,
      operation: 'cluster.snapshot',
      kubeconfig,
      context,
      namespace: 'default',
    })
  })

  it('supports an explicit job ID and omits an absent namespace', async () => {
    const explicitJobId = '22222222-2222-4222-8222-222222222222'
    const fetchMock = stubFetch(
      response(pairingResponse()),
      response({ ...snapshotResponse(), jobId: explicitJobId }),
    )

    await snapshotCluster({ jobId: explicitJobId, kubeconfig, context })

    expect(requestBody(fetchMock, 1)).toEqual({
      version: 1,
      jobId: explicitJobId,
      operation: 'cluster.snapshot',
      kubeconfig,
      context,
    })
  })

  it('reuses pairing for health and sends the exact health envelope', async () => {
    const fetchMock = stubFetch(
      response(pairingResponse()),
      response({ status: 'ok' }),
      response({ status: 'ok' }),
    )

    await checkClusterHealth()
    await checkClusterHealth()

    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/__kubecanvas/cluster-session')
    expect(fetchMock.mock.calls[1]?.[0]).toBe(`${clusterUrl}/v1/health`)
    expect(fetchMock.mock.calls[2]?.[0]).toBe(`${clusterUrl}/v1/health`)
    expect(requestBody(fetchMock, 1)).toEqual({ version: 1 })
    expect(requestBody(fetchMock, 2)).toEqual({ version: 1 })
  })

  it('sends the disconnect operation and clears local pairing', async () => {
    window.sessionStorage.setItem(storageKey, JSON.stringify(pairingResponse()))
    const fetchMock = stubFetch(response({ status: 'disconnected' }))

    await disconnectCluster()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${clusterUrl}/v1/cluster/disconnect`)
    expect(requestBody(fetchMock, 0)).toEqual({ version: 1, operation: 'cluster.disconnect' })
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      headers: {
        'Content-Type': 'application/json',
        'X-KubeCanvas-Session': sessionToken,
      },
    })
    expect(window.sessionStorage.getItem(storageKey)).toBeNull()
  })
})

describe('cluster DTO validation', () => {
  it.each([
    ['missing contexts', {}],
    ['null contexts', { contexts: null }],
    ['missing name', { contexts: [{ cluster: 'cluster', namespace: '' }] }],
    ['empty cluster', { contexts: [{ name: context, cluster: '', namespace: '' }] }],
    ['wrong namespace type', { contexts: [{ name: context, cluster: 'cluster', namespace: 42 }] }],
  ])('rejects malformed contexts with %s', async (_name, body) => {
    stubFetch(response(pairingResponse()), response(body))

    const error = await listClusterContexts(kubeconfig).catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(ClusterError)
    expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE', retryable: false })
  })

  it.each([
    ['a mismatched job ID', { ...snapshotResponse(), jobId: 'different-job' }],
    ['a non-complete status', { ...snapshotResponse(), status: 'partial' }],
    ['missing resources', { ...snapshotResponse(), resources: undefined }],
    ['missing warnings', { ...snapshotResponse(), warnings: undefined }],
    ['missing provenance', { ...snapshotResponse(), provenance: undefined }],
    ['wrong provenance context', {
      ...snapshotResponse(),
      provenance: { ...snapshotResponse().provenance, context: 'other-context' },
    }],
    ['missing server version', {
      ...snapshotResponse(),
      provenance: { ...snapshotResponse().provenance, serverVersion: undefined },
    }],
    ['missing collection start', {
      ...snapshotResponse(),
      provenance: { ...snapshotResponse().provenance, collectionStartedAt: undefined },
    }],
  ])('rejects malformed snapshots with %s', async (_name, body) => {
    stubFetch(response(pairingResponse()), response(body))

    const error = await snapshotCluster({ kubeconfig, context }).catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(ClusterError)
    expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE', retryable: false })
  })

  const requiredResourceFields = [
    'id', 'apiVersion', 'kind', 'name', 'namespace', 'uid', 'resourceVersion',
    'generation', 'observedAt', 'source', 'context', 'raw',
  ] as const

  it.each(requiredResourceFields)('rejects a missing required resource field: %s', async (field) => {
    const resource = { ...observedResource(), [field]: undefined }
    stubFetch(response(pairingResponse()), response({ ...snapshotResponse(), resources: [resource] }))

    const error = await snapshotCluster({ kubeconfig, context }).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE', retryable: false })
  })

  it.each([
    ['a mismatched ID', { id: 'core/ConfigMap/default/other' }],
    ['an absolute ID path', { id: '/core/ConfigMap/default/demo' }],
    ['a traversal ID path', { id: 'core/ConfigMap/default/..' }],
    ['a traversal resource name', { id: 'core/ConfigMap/default/..', name: '..' }],
    ['an invalid API version path', { id: '../ConfigMap/default/demo', apiVersion: '..' }],
    ['an empty name', { id: 'core/ConfigMap/default/', name: '' }],
    ['an empty UID', { uid: '' }],
    ['an empty resource version', { resourceVersion: '' }],
    ['a non-number generation', { generation: '3' }],
    ['a non-finite generation', { generation: Number.POSITIVE_INFINITY }],
    ['a missing observation time', { observedAt: '' }],
    ['a non-cluster source', { source: 'declared' }],
    ['a mismatched resource context', { context: 'other-context' }],
    ['a non-object raw value', { raw: [] }],
  ])('rejects an invalid observed resource with %s', async (_name, override) => {
    const resource = { ...observedResource(), ...override }
    const body = _name === 'a non-finite generation'
      ? JSON.stringify({ ...snapshotResponse(), resources: [resource] }).replace('"generation":null', '"generation":1e400')
      : { ...snapshotResponse(), resources: [resource] }
    stubFetch(response(pairingResponse()), response(body))

    const error = await snapshotCluster({ kubeconfig, context }).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE', retryable: false })
  })

  it.each(['Secret', 'secret', 'SECRET', 'SecretList', 'secretlist'])('always rejects observed kind %s', async (kind) => {
    const resource = { ...observedResource(), id: `core/${kind}/default/demo`, kind }
    stubFetch(response(pairingResponse()), response({ ...snapshotResponse(), resources: [resource] }))

    const error = await snapshotCluster({ kubeconfig, context }).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE', retryable: false })
  })

  it('rejects more than 500 resources without truncating observed evidence', async () => {
    const resources = Array.from({ length: 501 }, (_, index) => ({
      ...observedResource(),
      id: `core/ConfigMap/default/item-${index}`,
      name: `item-${index}`,
      uid: `uid-${index}`,
    }))
    stubFetch(response(pairingResponse()), response({ ...snapshotResponse(), resources }))

    const error = await snapshotCluster({ kubeconfig, context }).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
  })

  it('rejects more than 8 MiB of raw observed source', async () => {
    const resource = { ...observedResource(), raw: { data: 'x'.repeat(8 * 1024 * 1024 + 1) } }
    stubFetch(response(pairingResponse()), response({ ...snapshotResponse(), resources: [resource] }))

    const error = await snapshotCluster({ kubeconfig, context }).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
  })

  it.each([
    ['more than 32 warnings', {
      ...snapshotResponse(),
      warnings: Array.from({ length: 33 }, () => ({ code: 'ACCESS_DENIED', message: 'Warning' })),
    }],
    ['a warning message over 512 characters', {
      ...snapshotResponse(),
      warnings: [{ code: 'ACCESS_DENIED', message: 'x'.repeat(513) }],
    }],
    ['a malformed warning code', {
      ...snapshotResponse(),
      warnings: [{ code: 'unsafe-code', message: 'Warning' }],
    }],
    ['a missing warning message', {
      ...snapshotResponse(),
      warnings: [{ code: 'ACCESS_DENIED' }],
    }],
  ])('rejects invalid or oversized warning metadata with %s', async (_name, body) => {
    stubFetch(response(pairingResponse()), response(body))

    const error = await snapshotCluster({ kubeconfig, context }).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
  })
})

describe('cluster response streaming and deadlines', () => {
  it('uses body readers instead of response.json for pairing, snapshot, and error bodies', async () => {
    const pairing = response(pairingResponse())
    const snapshot = response(snapshotResponse())
    const failed = response({
      jobId,
      status: 'failed',
      error: { code: 'RBAC_FORBIDDEN', message: 'Do not display', retryable: false },
    }, 403)
    const pairingJson = vi.spyOn(pairing, 'json')
    const snapshotJson = vi.spyOn(snapshot, 'json')
    const failedJson = vi.spyOn(failed, 'json')
    stubFetch(pairing, snapshot, failed)

    await snapshotCluster({ kubeconfig, context })
    const error = await snapshotCluster({ kubeconfig, context }).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'RBAC_FORBIDDEN' })
    expect(pairingJson).not.toHaveBeenCalled()
    expect(snapshotJson).not.toHaveBeenCalled()
    expect(failedJson).not.toHaveBeenCalled()
  })

  it.each([
    ['pairing', 64 * 1024 + 1, 'CLUSTER_INVALID_RESPONSE'],
    ['snapshot', 9 * 1024 * 1024 + 1, 'CLUSTER_INVALID_RESPONSE'],
  ])('rejects an over-limit %s Content-Length', async (_name, length, code) => {
    const target = _name === 'pairing' ? response(pairingResponse()) : response(snapshotResponse())
    target.headers.set('Content-Length', String(length))
    stubFetch(...(_name === 'pairing' ? [target] : [response(pairingResponse()), target]))

    const error = await snapshotCluster({ kubeconfig, context }).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code })
  })

  it('does not let a stalled cancellation defeat the response deadline', async () => {
    let cancelled = false
    const stream = new ReadableStream<Uint8Array>({
      cancel() {
        cancelled = true
        return new Promise<void>(() => {})
      },
    })
    const snapshot = new Response(stream)
    snapshot.headers.set('Content-Length', String(9 * 1024 * 1024 + 1))
    stubFetch(response(pairingResponse()), snapshot)

    const error = await snapshotCluster({ kubeconfig, context }).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
    expect(cancelled).toBe(true)
  })

  it('bounds error bodies and never exposes their raw text', async () => {
    const failed = response({
      jobId,
      status: 'failed',
      error: { code: 'CLUSTER_FAILED', message: `raw ${kubeconfig}`, retryable: false },
    }, 422)
    failed.headers.set('Content-Length', String(64 * 1024 + 1))
    stubFetch(response(pairingResponse()), failed)

    const error = await snapshotCluster({ kubeconfig, context }).catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(ClusterError)
    expect(['CLUSTER_INVALID_RESPONSE', 'CLUSTER_REQUEST_FAILED']).toContain((error as ClusterError).code)
    expect(exposedError(error)).not.toContain(kubeconfig)
  })

  it('cancels an actual chunked snapshot stream when its bytes exceed 9 MiB', async () => {
    let cancelled = false
    let pulls = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1
        if (pulls === 1) controller.enqueue(new Uint8Array(6 * 1024 * 1024))
        else if (pulls === 2) {
          controller.enqueue(new Uint8Array(3 * 1024 * 1024 + 1))
          return new Promise<void>(() => {})
        }
        return undefined
      },
      cancel() { cancelled = true },
    })
    const snapshot = new Response(stream, { headers: { 'Content-Type': 'application/json' } })
    const snapshotJson = vi.spyOn(snapshot, 'json')
    stubFetch(response(pairingResponse()), snapshot)

    const error = await snapshotCluster({ kubeconfig, context }).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
    expect(cancelled).toBe(true)
    expect(pulls).toBe(2)
    expect(snapshotJson).not.toHaveBeenCalled()
  })

  it.each([
    ['pairing', () => [new Response(null)], 'CLUSTER_UNAVAILABLE'],
    ['snapshot', () => [response(pairingResponse()), new Response(null)], 'CLUSTER_INVALID_RESPONSE'],
    ['error', () => [response(pairingResponse()), new Response(null, { status: 422 })], 'CLUSTER_REQUEST_FAILED'],
  ])('handles a null %s body safely', async (_name, responses, code) => {
    stubFetch(...responses())

    const error = await snapshotCluster({ kubeconfig, context }).catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(ClusterError)
    expect(error).toMatchObject({ code })
  })

  it('times out pairing after 10 seconds without retrying', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn(() => new Promise<Response>(() => {}))
    vi.stubGlobal('fetch', fetchMock)

    const pending = snapshotCluster({ kubeconfig, context }).catch((reason: unknown) => reason)
    await vi.advanceTimersByTimeAsync(10_000)
    const error = await Promise.race([pending, Promise.resolve('still pending')])

    expect(error).toMatchObject({ code: 'CLUSTER_TIMEOUT', retryable: true })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('times out snapshot body streaming after 15 seconds and cancels the reader', async () => {
    vi.useFakeTimers()
    window.sessionStorage.setItem(storageKey, JSON.stringify(pairingResponse()))
    let cancelled = false
    const stream = new ReadableStream<Uint8Array>({ cancel() { cancelled = true } })
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response(stream))
    vi.stubGlobal('fetch', fetchMock)

    const pending = snapshotCluster({ kubeconfig, context }).catch((reason: unknown) => reason)
    await vi.advanceTimersByTimeAsync(15_000)
    const error = await Promise.race([pending, Promise.resolve('still pending')])

    expect(error).toMatchObject({ code: 'CLUSTER_TIMEOUT', retryable: true })
    expect(cancelled).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('times out a stalled health request with cached pairing after 10 seconds', async () => {
    vi.useFakeTimers()
    window.sessionStorage.setItem(storageKey, JSON.stringify(pairingResponse()))
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})))

    let settled = false
    const pending = checkClusterHealth().catch((reason: unknown) => reason).finally(() => { settled = true })
    await vi.advanceTimersByTimeAsync(10_000)

    expect(settled).toBe(true)
    await expect(pending).resolves.toMatchObject({ code: 'CLUSTER_TIMEOUT' })
  })
})

describe('cluster failures, abort, and re-pairing', () => {
  it('passes through only safe nested codes and never reflects server messages or kubeconfig', async () => {
    stubFetch(response(pairingResponse()), response({
      jobId,
      status: 'failed',
      error: { code: 'RBAC_FORBIDDEN', message: `Denied ${kubeconfig} ${sessionToken}`, retryable: false },
    }, 422))

    const error = await snapshotCluster({ kubeconfig, context }).catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(ClusterError)
    expect(error).toMatchObject({
      code: 'RBAC_FORBIDDEN',
      message: 'The local cluster helper could not complete the request.',
      retryable: false,
    })
    expect(exposedError(error)).not.toContain(kubeconfig)
    expect(exposedError(error)).not.toContain(sessionToken)
  })

  it('falls back to CLUSTER_REQUEST_FAILED for an unsafe nested code', async () => {
    const unsafeCode = `unsafe-${kubeconfig}`
    stubFetch(response(pairingResponse()), response({
      jobId,
      status: 'failed',
      error: { code: unsafeCode, message: kubeconfig, retryable: false },
    }, 422))

    const error = await snapshotCluster({ kubeconfig, context }).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'CLUSTER_REQUEST_FAILED', retryable: false })
    expect(exposedError(error)).not.toContain(unsafeCode)
    expect(exposedError(error)).not.toContain(kubeconfig)
  })

  it('clears auth pairing and re-pairs only on the next explicit snapshot', async () => {
    window.sessionStorage.setItem(storageKey, JSON.stringify(pairingResponse()))
    const replacementToken = 'fedcba9876543210fedcba9876543210'
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({
        jobId,
        status: 'failed',
        error: { code: 'SESSION_EXPIRED', message: 'Stale session', retryable: false },
      }, 403))
      .mockResolvedValueOnce(response({ ...pairingResponse(), sessionToken: replacementToken }))
      .mockResolvedValueOnce(response(snapshotResponse()))
    vi.stubGlobal('fetch', fetchMock)

    const error = await snapshotCluster({ kubeconfig, context }).catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(ClusterError)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(window.sessionStorage.getItem(storageKey)).toBeNull()

    await snapshotCluster({ kubeconfig, context })

    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(fetchMock.mock.calls[1]?.[0]).toBe('/__kubecanvas/cluster-session')
    expect(fetchMock.mock.calls[2]?.[1]).toMatchObject({
      headers: { 'X-KubeCanvas-Session': replacementToken },
    })
  })

  it('clears network pairing without retrying and returns a safe request failure', async () => {
    window.sessionStorage.setItem(storageKey, JSON.stringify(pairingResponse()))
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError(`Connection failed ${kubeconfig}`))
      .mockResolvedValueOnce(response(pairingResponse()))
      .mockResolvedValueOnce(response(snapshotResponse()))
    vi.stubGlobal('fetch', fetchMock)

    const error = await snapshotCluster({ kubeconfig, context }).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'CLUSTER_REQUEST_FAILED', retryable: true })
    expect(exposedError(error)).not.toContain(kubeconfig)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(window.sessionStorage.getItem(storageKey)).toBeNull()

    await snapshotCluster({ kubeconfig, context })

    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(fetchMock.mock.calls[1]?.[0]).toBe('/__kubecanvas/cluster-session')
  })

  it.each([401, 403])('reports health auth status %s as unavailable and clears pairing', async (status) => {
    window.sessionStorage.setItem(storageKey, JSON.stringify(pairingResponse()))
    const fetchMock = stubFetch(response({
      status: 'failed',
      error: { code: 'SESSION_EXPIRED', message: kubeconfig, retryable: false },
    }, status))

    const error = await checkClusterHealth().catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'CLUSTER_UNAVAILABLE', retryable: true })
    expect(exposedError(error)).not.toContain(kubeconfig)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(window.sessionStorage.getItem(storageKey)).toBeNull()
  })

  it('reports health network failure as unavailable and clears pairing', async () => {
    window.sessionStorage.setItem(storageKey, JSON.stringify(pairingResponse()))
    const fetchMock = vi.fn().mockRejectedValueOnce(new TypeError(kubeconfig))
    vi.stubGlobal('fetch', fetchMock)

    const error = await checkClusterHealth().catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'CLUSTER_UNAVAILABLE', retryable: true })
    expect(exposedError(error)).not.toContain(kubeconfig)
    expect(window.sessionStorage.getItem(storageKey)).toBeNull()
  })

  it('disconnects by operation on abort, returns a safe AbortError, and never retries snapshot', async () => {
    const controller = new AbortController()
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/__kubecanvas/cluster-session') return response(pairingResponse())
      if (url.endsWith('/v1/cluster/snapshot')) {
        controller.abort()
        throw new DOMException(`Aborted ${kubeconfig} ${sessionToken}`, 'AbortError')
      }
      if (url.endsWith('/v1/cluster/disconnect')) return response({ status: 'disconnected' })
      throw new Error('Unexpected request')
    })
    vi.stubGlobal('fetch', fetchMock)

    const error = await snapshotCluster({ kubeconfig, context }, controller.signal).catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(DOMException)
    expect(error).toMatchObject({ name: 'AbortError' })
    expect(exposedError(error)).not.toContain(kubeconfig)
    expect(exposedError(error)).not.toContain(sessionToken)
    expect(fetchMock.mock.calls.filter((call) => String(call[0]).endsWith('/v1/cluster/snapshot'))).toHaveLength(1)
    expect(fetchMock.mock.calls[2]?.[0]).toBe(`${clusterUrl}/v1/cluster/disconnect`)
    expect(requestBody(fetchMock, 2)).toEqual({ version: 1, operation: 'cluster.disconnect' })
  })

  it('bounds best-effort abort disconnect to one second', async () => {
    vi.useFakeTimers()
    const controller = new AbortController()
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/__kubecanvas/cluster-session') return response(pairingResponse())
      if (url.endsWith('/v1/cluster/snapshot')) {
        controller.abort()
        throw new DOMException('Aborted', 'AbortError')
      }
      if (url.endsWith('/v1/cluster/disconnect')) return new Promise<Response>(() => {})
      throw new Error('Unexpected request')
    })
    vi.stubGlobal('fetch', fetchMock)

    let settled = false
    const pending = snapshotCluster({ kubeconfig, context }, controller.signal)
      .catch((reason: unknown) => reason)
      .finally(() => { settled = true })
    await vi.advanceTimersByTimeAsync(1_000)

    expect(settled).toBe(true)
    await expect(pending).resolves.toMatchObject({ name: 'AbortError' })
  })
})
