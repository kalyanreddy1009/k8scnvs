import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  checkClusterHealth,
  ClusterError,
  clusterResourceGvr,
  disconnectCluster,
  listClusterContexts,
  prepareCloudExec,
  resetClusterPairingForTests,
  snapshotCluster,
  watchCluster,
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
      resourceVersions: { 'v1/configmaps': '23' },
    },
  }
}

function response(body: unknown, status = 200): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function watchInput(overrides: Record<string, unknown> = {}) {
  return {
    jobId,
    kubeconfig,
    context,
    namespace: 'default',
    resourceVersions: { 'v1/configmaps': '23' },
    ...overrides,
  }
}

function bookmarkEvent(overrides: Record<string, unknown> = {}) {
  return {
    jobId,
    type: 'BOOKMARK',
    observedAt,
    gvr: 'v1/configmaps',
    resourceVersion: '23',
    ...overrides,
  }
}

function resourceEvent(type = 'ADDED', overrides: Record<string, unknown> = {}) {
  return {
    ...bookmarkEvent({ type, resourceVersion: '24' }),
    resource: { ...observedResource(), resourceVersion: '24' },
    ...overrides,
  }
}

function reconnectEvent(resourceVersion = '23', overrides: Record<string, unknown> = {}) {
  return bookmarkEvent({
    type: 'RECONNECT',
    resourceVersion,
    status: 'watch reconnect attempt 1 of 3',
    ...overrides,
  })
}

function relistEvent(overrides: Record<string, unknown> = {}) {
  return bookmarkEvent({
    type: 'RELIST',
    resourceVersion: '28',
    chunk: 1,
    complete: true,
    resources: [],
    ...overrides,
  })
}

function relistResources(start: number, count: number) {
  return Array.from({ length: count }, (_, index) => {
    const name = `item-${start + index}`
    return {
      ...observedResource(),
      id: `core/ConfigMap/default/${name}`,
      name,
      uid: `uid-${start + index}`,
      raw: { ...observedResource().raw, metadata: { name, namespace: 'default' } },
    }
  })
}

function watchResponse(events: unknown[] | string): Response {
  const body = Array.isArray(events)
    ? events.length === 0 ? '' : `${events.map((event) => JSON.stringify(event)).join('\n')}\n`
    : events
  return new Response(body, { headers: { 'Content-Type': 'application/x-ndjson' } })
}

function chunkedWatchResponse(chunks: Uint8Array[], onCancel: () => void = () => {}): Response {
  let index = 0
  return new Response(new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = chunks[index]
      if (chunk) controller.enqueue(chunk)
      else controller.close()
      index += 1
    },
    cancel: onCancel,
  }), { headers: { 'Content-Type': 'application/x-ndjson' } })
}

function cachePairing(): void {
  window.sessionStorage.setItem(storageKey, JSON.stringify(pairingResponse()))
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

  it('prepares sanitized per-context cloud plans with their exact API server destination', async () => {
    const preparation = {
      contexts: [{ name: context, cluster: 'cluster', namespace: 'default' }],
      plans: [{ provider: 'gke', context, server: 'https://cluster.example', resolvedCommand: 'C:\\\\approved\\\\plugin.exe', args: ['--use_application_default_credentials'] }],
    }
    const fetchMock = stubFetch(response(pairingResponse()), response(preparation))

    await expect(prepareCloudExec(kubeconfig, context)).resolves.toEqual(preparation)

    expect(fetchMock.mock.calls[1]?.[0]).toBe(`${clusterUrl}/v1/cluster/exec/prepare`)
    expect(requestBody(fetchMock, 1)).toEqual({ version: 1, kubeconfig, context })
    expect(requestBody(fetchMock, 1)).not.toHaveProperty('operation')
  })

  it('rejects unknown or credential-like fields in cloud preparation responses', async () => {
    const fetchMock = stubFetch(response(pairingResponse()), response({
      contexts: [{ name: context, cluster: 'cluster', namespace: 'default' }],
      plans: [{ provider: 'gke', context, server: 'https://cluster.example', resolvedCommand: 'C:\\\\approved\\\\plugin.exe', args: ['--use_application_default_credentials'], token: 'provider-token-canary' }],
    }))

    const error = await prepareCloudExec(kubeconfig).catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(ClusterError)
    expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
    expect(exposedError(error)).not.toContain('provider-token-canary')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it.each([
    'http://cluster.example',
    'https://user@cluster.example',
    'https://CLUSTER.example',
    'https://cluster.example:443',
    'https://cluster.example/path?credential=canary',
  ])('rejects a noncanonical or unsafe cloud API server: %s', async (server) => {
    const fetchMock = stubFetch(response(pairingResponse()), response({
      contexts: [{ name: context, cluster: 'cluster', namespace: 'default' }],
      plans: [{ provider: 'gke', context, server, resolvedCommand: 'C:\\\\approved\\\\plugin.exe', args: ['--use_application_default_credentials'] }],
    }))

    const error = await prepareCloudExec(kubeconfig).catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(ClusterError)
    expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['wrong prefix', ['eks', 'get-token', '--cluster', 'demo']],
    ['invalid cluster', ['eks', 'get-token', '--cluster-name', '-bad']],
    ['duplicate option', ['eks', 'get-token', '--cluster-name', 'demo', '--region', 'us-east-1', '--region', 'us-west-2']],
    ['invalid region', ['eks', 'get-token', '--cluster-name', 'demo', '--region', 'US-EAST-1']],
    ['invalid role', ['eks', 'get-token', '--cluster-name', 'demo', '--role-arn', 'arn:aws:iam::user:role/demo']],
    ['non-json output', ['eks', 'get-token', '--cluster-name', 'demo', '--output', 'text']],
    ['extra flag', ['eks', 'get-token', '--cluster-name', 'demo', '--debug', 'true']],
  ])('rejects malformed EKS plan arguments: %s', async (_name, args) => {
    const fetchMock = stubFetch(response(pairingResponse()), response({
      contexts: [{ name: context, cluster: 'cluster', namespace: 'default' }],
      plans: [{ provider: 'eks', context, server: 'https://cluster.example', resolvedCommand: 'C:\\\\approved\\\\aws.exe', args }],
    }))

    const error = await prepareCloudExec(kubeconfig).catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(ClusterError)
    expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('sends identical cloud confirmation objects on snapshot and watch', async () => {
    const cloudExecConfirmation = { provider: 'eks' as const, context, server: 'https://cluster.example', resolvedCommand: 'C:\\\\approved\\\\aws.exe', args: ['eks', 'get-token', '--cluster-name', 'demo'] }
    const fetchMock = stubFetch(
      response(pairingResponse()),
      response(snapshotResponse()),
      new Response('', { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } }),
    )

    await snapshotCluster({ kubeconfig, context, cloudExecConfirmation })
    await watchCluster(watchInput({ cloudExecConfirmation }), () => undefined)

    expect(requestBody(fetchMock, 1)).toMatchObject({ operation: 'cluster.snapshot', cloudExecConfirmation })
    expect(requestBody(fetchMock, 2)).toMatchObject({ operation: 'cluster.watch', cloudExecConfirmation })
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

  it('rejects duplicate canonical observed identities before graph construction', async () => {
    const duplicate = { ...observedResource(), uid: '00000000-0000-4000-8000-000000000001' }
    const fetchMock = stubFetch(response(pairingResponse()), response({
      ...snapshotResponse(),
      resources: [observedResource(), duplicate],
    }))

    const error = await snapshotCluster({ kubeconfig, context }).catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(ClusterError)
    expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE', retryable: false })
    expect(fetchMock).toHaveBeenCalledTimes(2)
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
    ['missing list resourceVersions', {
      ...snapshotResponse(),
      provenance: { ...snapshotResponse().provenance, resourceVersions: undefined },
    }],
    ['null list resourceVersions', {
      ...snapshotResponse(),
      provenance: { ...snapshotResponse().provenance, resourceVersions: null },
    }],
    ['a Secret list resourceVersion', {
      ...snapshotResponse(),
      provenance: { ...snapshotResponse().provenance, resourceVersions: { 'v1/secrets': '23' } },
    }],
    ['an unknown list GVR', {
      ...snapshotResponse(),
      provenance: { ...snapshotResponse().provenance, resourceVersions: { 'example.com/v1/widgets': '23' } },
    }],
    ['a non-numeric list resourceVersion', {
      ...snapshotResponse(),
      provenance: { ...snapshotResponse().provenance, resourceVersions: { 'v1/configmaps': 'abc' } },
    }],
    ['a non-canonical list resourceVersion', {
      ...snapshotResponse(),
      provenance: { ...snapshotResponse().provenance, resourceVersions: { 'v1/configmaps': '023' } },
    }],
    ['an overflowing list resourceVersion', {
      ...snapshotResponse(),
      provenance: {
        ...snapshotResponse().provenance,
        resourceVersions: { 'v1/configmaps': '18446744073709551616' },
      },
    }],
  ])('rejects malformed snapshots with %s', async (_name, body) => {
    stubFetch(response(pairingResponse()), response(body))

    const error = await snapshotCluster({ kubeconfig, context }).catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(ClusterError)
    expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE', retryable: false })
  })

  it('accepts a canonical cluster-scoped ID while preserving an empty namespace', async () => {
    const namespace = {
      ...observedResource(),
      id: 'core/Namespace/<cluster>/default',
      kind: 'Namespace',
      name: 'default',
      namespace: '',
      raw: { apiVersion: 'v1', kind: 'Namespace', metadata: { name: 'default' } },
    }
    const snapshot = {
      ...snapshotResponse(),
      resources: [namespace],
      provenance: { ...snapshotResponse().provenance, resourceVersions: { 'v1/namespaces': '23' } },
    }
    stubFetch(response(pairingResponse()), response(snapshot))

    const result = await snapshotCluster({ kubeconfig, context })

    expect(result.resources).toHaveLength(1)
    expect(result.resources[0]).toMatchObject({ id: 'core/Namespace/<cluster>/default', namespace: '' })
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
    ['a non-numeric resource version', { resourceVersion: 'abc' }],
    ['a non-canonical resource version', { resourceVersion: '017' }],
    ['an overflowing resource version', { resourceVersion: '18446744073709551616' }],
    ['a non-number generation', { generation: '3' }],
    ['a non-finite generation', { generation: Number.POSITIVE_INFINITY }],
    ['a missing observation time', { observedAt: '' }],
    ['a non-cluster source', { source: 'declared' }],
    ['a mismatched resource context', { context: 'other-context' }],
    ['a non-object raw value', { raw: [] }],
    ['a raw Secret behind another kind', { raw: { ...observedResource().raw, kind: 'Secret' } }],
    ['mismatched raw identity', {
      raw: { ...observedResource().raw, metadata: { name: 'other', namespace: 'default' } },
    }],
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

describe('cluster watch requests and events', () => {
  it('sends the exact authenticated envelope, emits every non-error event, and completes normally', async () => {
    cachePairing()
    const events = [
      resourceEvent(),
      resourceEvent('MODIFIED', {
        resourceVersion: '25',
        resource: { ...observedResource(), resourceVersion: '25' },
      }),
      resourceEvent('DELETED', {
        resourceVersion: '26',
        resource: { ...observedResource(), resourceVersion: '26' },
      }),
      bookmarkEvent({ resourceVersion: '27' }),
      relistEvent({ resources: [{ ...observedResource(), resourceVersion: '24' }] }),
      bookmarkEvent({ type: 'RECONNECT', resourceVersion: '28', status: 'watch reconnect attempt 1 of 3' }),
    ]
    const fetchMock = stubFetch(watchResponse(events))
    const onEvent = vi.fn()

    await expect(watchCluster(watchInput(), onEvent)).resolves.toBeUndefined()

    expect(onEvent.mock.calls.map(([event]) => event)).toEqual(events)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${clusterUrl}/v1/cluster/watch`)
    expect(requestBody(fetchMock, 0)).toEqual({
      version: 1,
      jobId,
      operation: 'cluster.watch',
      kubeconfig,
      context,
      namespace: 'default',
      resourceVersions: { 'v1/configmaps': '23' },
    })
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-KubeCanvas-Session': sessionToken,
      },
    })
    expect(String(fetchMock.mock.calls[0]?.[0])).not.toContain(kubeconfig)
    expect(String(fetchMock.mock.calls[0]?.[0])).not.toContain(sessionToken)
  })

  it('accepts an empty resourceVersions map, generates a job ID, and omits an absent namespace', async () => {
    cachePairing()
    const fetchMock = stubFetch(watchResponse([]))

    await expect(watchCluster(watchInput({
      jobId: undefined,
      namespace: undefined,
      resourceVersions: {},
      url: 'https://attacker.invalid',
    }), vi.fn())).resolves.toBeUndefined()

    expect(window.crypto.randomUUID).toHaveBeenCalledTimes(1)
    expect(requestBody(fetchMock, 0)).toEqual({
      version: 1,
      jobId,
      operation: 'cluster.watch',
      kubeconfig,
      context,
      resourceVersions: {},
    })
  })

  it('accepts the largest canonical unsigned resourceVersion', async () => {
    cachePairing()
    stubFetch(watchResponse([bookmarkEvent({ resourceVersion: '18446744073709551615' })]))
    const onEvent = vi.fn()

    await watchCluster(watchInput(), onEvent)

    expect(onEvent).toHaveBeenCalledWith(bookmarkEvent({ resourceVersion: '18446744073709551615' }))
  })

  it('decodes one-byte chunks, split CRLF, and split multibyte UTF-8', async () => {
    cachePairing()
    const first = resourceEvent()
    const second = bookmarkEvent({ resourceVersion: '25' })
    const bytes = new TextEncoder().encode(`${JSON.stringify(first)}\r\n${JSON.stringify(second)}\r\n`)
    const chunks = Array.from(bytes, (_byte, index) => bytes.slice(index, index + 1))
    stubFetch(chunkedWatchResponse(chunks))
    const onEvent = vi.fn()

    await watchCluster(watchInput(), onEvent)

    expect(onEvent.mock.calls.map(([event]) => event)).toEqual([first, second])
  })

  it('preserves multibyte raw evidence across chunk boundaries', async () => {
    cachePairing()
    const event = resourceEvent('ADDED', {
      resource: {
        ...observedResource(),
        resourceVersion: '24',
        raw: { ...observedResource().raw, data: { visible: 'actual-🙂-λ-東京' } },
      },
    })
    const bytes = new TextEncoder().encode(`${JSON.stringify(event)}\n`)
    const split = bytes.findIndex((byte) => byte === 0xf0)
    expect(split).toBeGreaterThan(0)
    stubFetch(chunkedWatchResponse([bytes.slice(0, split + 1), bytes.slice(split + 1)]))
    const onEvent = vi.fn()

    await watchCluster(watchInput(), onEvent)

    expect(onEvent.mock.calls[0]?.[0]).toEqual(event)
  })

  it('exposes ordered multi-chunk RELIST events without treating nonfinal chunks as complete', async () => {
    cachePairing()
    const events = [
      relistEvent({ chunk: 1, complete: false, resources: relistResources(0, 1) }),
      relistEvent({ chunk: 2, complete: false, resources: relistResources(1, 1) }),
      relistEvent({ chunk: 3, complete: true, resources: [] }),
    ]
    stubFetch(watchResponse(events))
    const onEvent = vi.fn()

    await expect(watchCluster(watchInput(), onEvent)).resolves.toBeUndefined()

    expect(onEvent.mock.calls.map(([event]) => event)).toEqual(events)
    expect(onEvent.mock.calls.map(([event]) => event.complete)).toEqual([false, false, true])
    expect(onEvent.mock.calls.map(([event]) => event.resources)).toHaveLength(3)
  })

  it.each(['application/json', 'text/plain', 'application/x-ndjson-without-utf8'])(
    'rejects invalid watch Content-Type %s',
    async (contentType) => {
      cachePairing()
      let cancelled = false
      const target = new Response(new ReadableStream<Uint8Array>({
        cancel() { cancelled = true },
      }), { headers: { 'Content-Type': contentType } })
      stubFetch(target)

      const error = await watchCluster(watchInput(), vi.fn()).catch((reason: unknown) => reason)

      expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE', retryable: false })
      expect(cancelled).toBe(true)
    },
  )
})

describe('cluster watch DTO validation', () => {
  it.each([
    ['a wrong job ID', bookmarkEvent({ jobId: 'different-job' })],
    ['an unknown type', bookmarkEvent({ type: 'UNKNOWN' })],
    ['an unknown field', bookmarkEvent({ extra: true })],
    ['a resource on BOOKMARK', bookmarkEvent({ resource: observedResource() })],
    ['resources instead of a resource on ADDED', resourceEvent('ADDED', { resource: undefined, resources: [] })],
    ['a Secret GVR', bookmarkEvent({ gvr: 'v1/secrets' })],
    ['an unknown GVR', bookmarkEvent({ gvr: 'example.com/v1/widgets' })],
    ['a subresource GVR', bookmarkEvent({ gvr: 'v1/configmaps/status' })],
    ['a missing observation time', bookmarkEvent({ observedAt: '' })],
    ['a wrong resource context', resourceEvent('ADDED', {
      resource: { ...observedResource(), resourceVersion: '24', context: 'other-context' },
    })],
    ['a mismatched event/resourceVersion', resourceEvent('ADDED', { resourceVersion: '25' })],
    ['a malformed resource ID', resourceEvent('ADDED', {
      resource: { ...observedResource(), resourceVersion: '24', id: '/core/ConfigMap/default/demo' },
    })],
    ['a raw Secret behind a ConfigMap', resourceEvent('ADDED', {
      resource: {
        ...observedResource(),
        resourceVersion: '24',
        raw: { ...observedResource().raw, kind: 'Secret' },
      },
    })],
    ['duplicate RELIST identities', relistEvent({
      resources: [
        { ...observedResource(), resourceVersion: '24' },
        { ...observedResource(), resourceVersion: '25' },
      ],
    })],
    ['a missing RELIST chunk', relistEvent({ chunk: undefined })],
    ['a missing RELIST completion flag', relistEvent({ complete: undefined })],
    ['a zero RELIST chunk', relistEvent({ chunk: 0 })],
    ['a fractional RELIST chunk', relistEvent({ chunk: 1.5 })],
    ['a non-boolean RELIST completion flag', relistEvent({ complete: 'yes' })],
    ['a control character in RECONNECT status', bookmarkEvent({
      type: 'RECONNECT', status: 'retrying\nwith raw details',
    })],
    ['credentials in RECONNECT status', bookmarkEvent({
      type: 'RECONNECT', status: `retrying ${kubeconfig} ${sessionToken}`,
    })],
    ['an oversized RECONNECT status', bookmarkEvent({ type: 'RECONNECT', status: 'x'.repeat(513) })],
  ])('rejects %s without emitting it', async (_name, event) => {
    cachePairing()
    stubFetch(watchResponse([event]))
    const onEvent = vi.fn()

    const error = await watchCluster(watchInput(), onEvent).catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(ClusterError)
    expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE', retryable: false })
    expect(onEvent).not.toHaveBeenCalled()
    expect(exposedError(error)).not.toContain(kubeconfig)
    expect(exposedError(error)).not.toContain(sessionToken)
  })

  it.each(['', '01', '-1', '1.5', 'abc', '18446744073709551616'])(
    'rejects invalid numeric event resourceVersion %s',
    async (resourceVersion) => {
      cachePairing()
      stubFetch(watchResponse([bookmarkEvent({ resourceVersion })]))

      const error = await watchCluster(watchInput(), vi.fn()).catch((reason: unknown) => reason)

      expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
    },
  )

  it('rejects a non-numeric resource resourceVersion', async () => {
    cachePairing()
    stubFetch(watchResponse([resourceEvent('ADDED', {
      resource: { ...observedResource(), resourceVersion: 'not-a-version' },
    })]))

    const error = await watchCluster(watchInput(), vi.fn()).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
  })

  it('rejects more than 500 resources in one RELIST', async () => {
    cachePairing()
    const resources = relistResources(0, 501)
    stubFetch(watchResponse([relistEvent({ resources })]))

    const error = await watchCluster(watchInput(), vi.fn()).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
  })

  it.each([
    ['starts after chunk one', [relistEvent({ chunk: 2 })]],
    ['skips a chunk', [
      relistEvent({ chunk: 1, complete: false }),
      relistEvent({ chunk: 3, complete: true }),
    ]],
    ['changes resourceVersion mid-list', [
      relistEvent({ chunk: 1, complete: false }),
      relistEvent({ chunk: 2, resourceVersion: '29', complete: true }),
    ]],
    ['changes GVR mid-list', [
      relistEvent({ chunk: 1, complete: false }),
      relistEvent({ chunk: 2, gvr: 'v1/pods', complete: true }),
    ]],
    ['repeats an identity across chunks', [
      relistEvent({ chunk: 1, complete: false, resources: [observedResource()] }),
      relistEvent({ chunk: 2, complete: true, resources: [observedResource()] }),
    ]],
  ])('rejects a RELIST sequence that %s', async (_name, events) => {
    cachePairing()
    stubFetch(watchResponse(events))
    const onEvent = vi.fn()

    const error = await watchCluster(watchInput(), onEvent).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
  })

  it('rejects normal EOF with an incomplete RELIST after exposing only the nonfinal chunk', async () => {
    cachePairing()
    const event = relistEvent({ complete: false, resources: relistResources(0, 1) })
    stubFetch(watchResponse([event]))
    const onEvent = vi.fn()

    const error = await watchCluster(watchInput(), onEvent).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
    expect(onEvent).toHaveBeenCalledTimes(1)
    expect(onEvent).toHaveBeenCalledWith(event)
  })

  it('rejects another event before a RELIST sequence completes', async () => {
    cachePairing()
    stubFetch(watchResponse([
      relistEvent({ chunk: 1, complete: false }),
      bookmarkEvent({ resourceVersion: '29' }),
    ]))
    const onEvent = vi.fn()

    const error = await watchCluster(watchInput(), onEvent).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
    expect(onEvent).toHaveBeenCalledTimes(1)
  })

  it('enforces the 500-resource limit across RELIST chunks', async () => {
    cachePairing()
    stubFetch(watchResponse([
      relistEvent({ chunk: 1, complete: false, resources: relistResources(0, 250) }),
      relistEvent({ chunk: 2, complete: true, resources: relistResources(250, 251) }),
    ]))
    const onEvent = vi.fn()

    const error = await watchCluster(watchInput(), onEvent).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
    expect(onEvent).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['v1/secrets', '23'],
    ['example.com/v1/widgets', '23'],
    ['v1/configmaps', '023'],
  ])('rejects unsafe local resourceVersions before making a request: %s=%s', async (gvr, resourceVersion) => {
    const fetchMock = stubFetch()

    const error = await watchCluster(watchInput({
      resourceVersions: { [gvr]: resourceVersion },
    }), vi.fn()).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('clusterResourceGvr', () => {
  it.each([
    ['a core type', { apiVersion: 'v1', kind: 'ConfigMap' }, 'v1/configmaps'],
    ['a grouped type', { apiVersion: 'apps/v1', kind: 'Deployment' }, 'apps/v1/deployments'],
    ['an unknown type', { apiVersion: 'example.com/v1', kind: 'Widget' }, undefined],
  ])('maps %s only through the exact read allowlist', (_name, resource, expected) => {
    expect(clusterResourceGvr(resource)).toBe(expected)
  })
})

describe('cluster watch last-good resource versions', () => {
  it.each([
    ['lower', '23'],
    ['higher', '25'],
  ])('rejects a %s RECONNECT resourceVersion than the tracked value', async (_name, resourceVersion) => {
    cachePairing()
    stubFetch(watchResponse([
      bookmarkEvent({ resourceVersion: '24' }),
      reconnectEvent(resourceVersion),
    ]))
    const onEvent = vi.fn()

    const error = await watchCluster(watchInput(), onEvent).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE', retryable: false })
    expect(onEvent).toHaveBeenCalledTimes(1)
  })

  it('keeps RV0 through synthetic initial ADDED events until a bookmark establishes the baseline', async () => {
    cachePairing()
    const added = (resourceVersion: string) => resourceEvent('ADDED', {
      resourceVersion,
      resource: { ...observedResource(), resourceVersion },
    })
    const events = [
      added('100'),
      added('90'),
      reconnectEvent('0'),
      bookmarkEvent({ resourceVersion: '80' }),
      added('70'),
      reconnectEvent('80'),
      added('81'),
      bookmarkEvent({ resourceVersion: '82' }),
      reconnectEvent('82'),
    ]
    stubFetch(watchResponse(events))
    const onEvent = vi.fn()

    await expect(watchCluster(watchInput({ resourceVersions: {} }), onEvent)).resolves.toBeUndefined()

    expect(onEvent.mock.calls.map(([event]) => event)).toEqual(events)
  })

  it('tracks independent GVRs and defaults a newly discovered GVR to RV0', async () => {
    cachePairing()
    const pod = {
      ...observedResource(),
      id: 'core/Pod/default/demo',
      kind: 'Pod',
      resourceVersion: '50',
      raw: { ...observedResource().raw, kind: 'Pod' },
    }
    const events = [
      resourceEvent('ADDED', { gvr: 'v1/pods', resourceVersion: '50', resource: pod }),
      reconnectEvent('0', { gvr: 'v1/pods' }),
      bookmarkEvent({ resourceVersion: '24' }),
      reconnectEvent('24'),
      bookmarkEvent({ gvr: 'v1/pods', resourceVersion: '51' }),
      reconnectEvent('51', { gvr: 'v1/pods' }),
    ]
    stubFetch(watchResponse(events))
    const onEvent = vi.fn()

    await expect(watchCluster(watchInput(), onEvent)).resolves.toBeUndefined()

    expect(onEvent.mock.calls.map(([event]) => event)).toEqual(events)
  })

  it('does not borrow another GVR resourceVersion for RECONNECT', async () => {
    cachePairing()
    stubFetch(watchResponse([
      bookmarkEvent({ resourceVersion: '24' }),
      bookmarkEvent({ gvr: 'v1/pods', resourceVersion: '51' }),
      reconnectEvent('51'),
    ]))
    const onEvent = vi.fn()

    const error = await watchCluster(watchInput({
      resourceVersions: { 'v1/configmaps': '23', 'v1/pods': '50' },
    }), onEvent).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
    expect(onEvent).toHaveBeenCalledTimes(2)
  })

  it('applies a new list resourceVersion only with the final RELIST chunk', async () => {
    cachePairing()
    const events = [
      relistEvent({ chunk: 1, complete: false }),
      relistEvent({ chunk: 2, complete: true }),
      reconnectEvent('28'),
    ]
    stubFetch(watchResponse(events))
    const onEvent = vi.fn()

    await expect(watchCluster(watchInput({ resourceVersions: {} }), onEvent)).resolves.toBeUndefined()

    expect(onEvent.mock.calls.map(([event]) => event)).toEqual(events)
  })
})

describe('cluster watch protocol failures and limits', () => {
  it('maps NDJSON ERROR to a safe stable ClusterError without emitting its message', async () => {
    cachePairing()
    stubFetch(watchResponse([bookmarkEvent({
      type: 'ERROR',
      error: { code: 'RBAC_FORBIDDEN', message: `Denied ${kubeconfig} ${sessionToken}`, retryable: false },
    })]))
    const onEvent = vi.fn()

    const error = await watchCluster(watchInput(), onEvent).catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(ClusterError)
    expect(error).toMatchObject({
      code: 'RBAC_FORBIDDEN',
      message: 'The local cluster helper could not complete the request.',
      retryable: false,
    })
    expect(onEvent).not.toHaveBeenCalled()
    expect(exposedError(error)).not.toContain(kubeconfig)
    expect(exposedError(error)).not.toContain(sessionToken)
  })

  it('falls back safely for an unsafe NDJSON ERROR code', async () => {
    cachePairing()
    stubFetch(watchResponse([bookmarkEvent({
      type: 'ERROR',
      error: { code: `unsafe-${kubeconfig}`, message: kubeconfig, retryable: false },
    })]))

    const error = await watchCluster(watchInput(), vi.fn()).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'CLUSTER_REQUEST_FAILED', retryable: false })
    expect(exposedError(error)).not.toContain(kubeconfig)
  })

  it('maps HTTP watch errors through the existing safe nested error handling', async () => {
    cachePairing()
    stubFetch(response({
      jobId,
      status: 'failed',
      error: { code: 'WATCH_LIMIT', message: kubeconfig, retryable: true },
    }, 429))

    const error = await watchCluster(watchInput(), vi.fn()).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'WATCH_LIMIT', message: expect.not.stringContaining(kubeconfig), retryable: true })
  })

  it.each([
    ['malformed JSON', '{"jobId":'],
    ['a partial trailing record', JSON.stringify(bookmarkEvent())],
    ['a blank record', '\n'],
  ])('rejects %s', async (_name, body) => {
    cachePairing()
    stubFetch(watchResponse(body))

    const error = await watchCluster(watchInput(), vi.fn()).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE', retryable: false })
  })

  it('rejects malformed UTF-8 split across chunks and cancels the reader', async () => {
    cachePairing()
    let cancelled = false
    const chunks = [
      new Uint8Array([0x7b, 0x22, 0xc3]),
      new Uint8Array([0x28, 0x22, 0x7d, 0x0a]),
    ]
    let index = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(chunks[index]!)
        index += 1
        if (index === chunks.length) return new Promise<void>(() => {})
        return undefined
      },
      cancel() { cancelled = true },
    })
    stubFetch(new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson' } }))

    const error = await watchCluster(watchInput(), vi.fn()).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
    expect(cancelled).toBe(true)
  })

  it('cancels an event as soon as its streaming bytes exceed 1 MiB', async () => {
    cachePairing()
    let cancelled = false
    let pulls = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1
        if (pulls === 1) {
          controller.enqueue(new Uint8Array(1024 * 1024))
          return undefined
        }
        return new Promise<void>(() => {})
      },
      cancel() { cancelled = true },
    })
    stubFetch(new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson' } }))

    const error = await watchCluster(watchInput(), vi.fn()).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
    expect(cancelled).toBe(true)
    expect(pulls).toBe(2)
  })

  it('enforces the 8 MiB raw evidence cap across RELIST chunks', async () => {
    cachePairing()
    const chunks = Array.from({ length: 9 }, (_, index) => {
      const name = `large-${index}`
      const resource = {
        ...observedResource(),
        id: `core/ConfigMap/default/${name}`,
        name,
        uid: `uid-${name}`,
        raw: {
          ...observedResource().raw,
          metadata: { name, namespace: 'default' },
          data: { visible: 'x'.repeat(950 * 1024) },
        },
      }
      const event = relistEvent({
        chunk: index + 1,
        complete: index === 8,
        resources: [resource],
      })
      return new TextEncoder().encode(`${JSON.stringify(event)}\n`)
    })
    stubFetch(chunkedWatchResponse(chunks))
    const onEvent = vi.fn()

    const error = await watchCluster(watchInput(), onEvent).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
    expect(onEvent).toHaveBeenCalledTimes(8)
  })

  it('enforces the 9 MiB connection cap while streaming valid individual events', async () => {
    cachePairing()
    let cancelled = false
    const event = new TextEncoder().encode(`${JSON.stringify(bookmarkEvent({
      observedAt: 'x'.repeat(1000 * 1024),
    }))}\n`)
    expect(event.byteLength).toBeLessThanOrEqual(1024 * 1024)
    let index = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        index += 1
        controller.enqueue(event)
        if (index === 10) return new Promise<void>(() => {})
        return undefined
      },
      cancel() { cancelled = true },
    })
    stubFetch(new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson' } }))
    const onEvent = vi.fn()

    const error = await watchCluster(watchInput(), onEvent).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
    expect(onEvent).toHaveBeenCalledTimes(9)
    expect(index).toBe(10)
    expect(cancelled).toBe(true)
  })

  it('rejects event 1025 without emitting it', async () => {
    cachePairing()
    const events = Array.from({ length: 1025 }, () => bookmarkEvent())
    stubFetch(watchResponse(events))
    const onEvent = vi.fn()

    const error = await watchCluster(watchInput(), onEvent).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
    expect(onEvent).toHaveBeenCalledTimes(1024)
  })

  it('maps transport failures to a safe retryable error without credentials', async () => {
    cachePairing()
    stubFetch()
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError(`failed ${kubeconfig} ${sessionToken}`)))

    const error = await watchCluster(watchInput(), vi.fn()).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'CLUSTER_REQUEST_FAILED', retryable: true })
    expect(exposedError(error)).not.toContain(kubeconfig)
    expect(exposedError(error)).not.toContain(sessionToken)
  })
})

describe('cluster watch abort and lifetime', () => {
  it('has no overall timeout, cancels the body on abort, and disconnects exactly once', async () => {
    vi.useFakeTimers()
    cachePairing()
    const controller = new AbortController()
    let cancelled = false
    const stream = new ReadableStream<Uint8Array>({ cancel() { cancelled = true } })
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/v1/cluster/watch')) {
        return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson' } })
      }
      if (url.endsWith('/v1/cluster/disconnect')) return response({ status: 'disconnected' })
      throw new Error('Unexpected request')
    })
    vi.stubGlobal('fetch', fetchMock)
    let settled = false
    const pending = watchCluster(watchInput(), vi.fn(), controller.signal)
      .catch((reason: unknown) => reason)
      .finally(() => { settled = true })

    await vi.advanceTimersByTimeAsync(60_000)
    expect(settled).toBe(false)
    expect(vi.getTimerCount()).toBe(0)

    controller.abort()
    const error = await pending

    expect(error).toBeInstanceOf(DOMException)
    expect(error).toMatchObject({ name: 'AbortError' })
    expect(exposedError(error)).not.toContain(kubeconfig)
    expect(exposedError(error)).not.toContain(sessionToken)
    expect(cancelled).toBe(true)
    expect(fetchMock.mock.calls.filter((call) => String(call[0]).endsWith('/v1/cluster/watch'))).toHaveLength(1)
    expect(fetchMock.mock.calls.filter((call) => String(call[0]).endsWith('/v1/cluster/disconnect'))).toHaveLength(1)
    expect(requestBody(fetchMock, 1)).toEqual({ version: 1, operation: 'cluster.disconnect' })
    expect(vi.getTimerCount()).toBe(0)
  })
})
