// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ClusterError,
  requestTelemetry,
  resetClusterPairingForTests,
  seedClusterPairingForTests,
  watchCluster,
} from '../cluster/client'
import { completeAI, getAIStatus } from './client'
import type { AICompletionInput, AIContext } from './types'

const jobId = '11111111-1111-4111-8111-111111111111'
const sessionToken = '0123456789abcdef0123456789abcdef'
const clusterUrl = 'http://127.0.0.1:43124'
const storageKey = 'k8scnvs-cluster-session-v1'
const canary = 'raw-provider-error-url-and-key-canary'
const context: AIContext = {
  resources: [{
    id: 'core/ConfigMap/default/settings',
    apiVersion: 'v1',
    kind: 'ConfigMap',
    name: 'settings',
    namespace: 'default',
    desired: {
      apiVersion: 'v1',
      kind: 'ConfigMap',
      metadata: { name: 'settings', namespace: 'default' },
      data: { greeting: 'hello' },
    },
  }],
}

function pairingResponse(token = sessionToken) {
  return { origin: window.location.origin, url: clusterUrl, sessionToken: token }
}

function response(body: unknown, status = 200, contentType = 'application/json'): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': contentType },
  })
}

function cachePairing(): void {
  seedClusterPairingForTests(pairingResponse())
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

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

function completeInput(overrides: Partial<AICompletionInput> = {}): AICompletionInput {
  return {
    question: 'Why did the replicas change?',
    consent: true,
    context,
    ...overrides,
  }
}

function configuredStatus(overrides: Record<string, unknown> = {}) {
  return {
    configured: true,
    provider: 'ollama',
    model: 'llama3.2',
    destination: 'http://127.0.0.1:11434',
    processing: 'local',
    verification: 'not-verified',
    ...overrides,
  }
}

function completionResponse(overrides: Record<string, unknown> = {}) {
  return {
    jobId,
    status: 'complete',
    provider: 'openai',
    model: 'gpt-4.1-mini',
    processing: 'remote',
    answer: 'The desired replica count is two and the observed count is three.',
    verification: 'not-verified',
    ...overrides,
  }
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

describe('AI status transport and DTOs', () => {
  it('pairs and sends only the exact authenticated status operation', async () => {
    const fetchMock = stubFetch(response(pairingResponse()), response({
      configured: false,
      verification: 'unavailable',
    }))

    await expect(getAIStatus()).resolves.toEqual({ configured: false, verification: 'unavailable' })

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/__k8scnvs/cluster-session')
    expect(fetchMock.mock.calls[1]?.[0]).toBe(`${clusterUrl}/v1/ai/status`)
    expect(requestBody(fetchMock, 1)).toEqual({ version: 1, operation: 'ai.status' })
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-K8scnvs-Session': sessionToken,
      },
    })
    expect(window.localStorage.length).toBe(0)
    expect(window.sessionStorage.length).toBe(0)
  })

  it('returns a configured provider without inventing verification', async () => {
    cachePairing()
    stubFetch(response(configuredStatus()))

    await expect(getAIStatus()).resolves.toEqual(configuredStatus())
  })

  it.each([
    ['an extra unavailable field', { configured: false, verification: 'unavailable', destination: canary }],
    ['wrong unavailable verification', { configured: false, verification: 'not-verified' }],
    ['an unknown provider', configuredStatus({ provider: canary })],
    ['a blank model', configuredStatus({ model: '' })],
    ['a blank destination', configuredStatus({ destination: '' })],
    ['unknown processing', configuredStatus({ processing: 'remote-canary' })],
    ['wrong verification', configuredStatus({ verification: 'verified' })],
    ['an extra configured field', configuredStatus({ apiKey: canary })],
  ])('rejects %s without exposing helper content', async (_name, body) => {
    cachePairing()
    stubFetch(response(body))

    const error = await getAIStatus().catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(ClusterError)
    expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE', retryable: false })
    expect(exposedError(error)).not.toContain(canary)
  })
})

describe('AI completion input and exact transport', () => {
  it('sends the exact consent envelope and returns only the typed completion', async () => {
    cachePairing()
    const fetchMock = stubFetch(response(completionResponse()))

    await expect(completeAI(completeInput())).resolves.toEqual(completionResponse())

    expect(window.crypto.randomUUID).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${clusterUrl}/v1/ai/complete`)
    expect(requestBody(fetchMock, 0)).toEqual({
      version: 1,
      jobId,
      operation: 'ai.complete',
      question: 'Why did the replicas change?',
      consent: true,
      context: { ...context, telemetry: [] },
    })
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-K8scnvs-Session': sessionToken,
      },
    })
    expect(JSON.stringify(fetchMock.mock.calls[0]?.[1]?.body)).not.toContain('apiKey')
    expect(JSON.stringify(fetchMock.mock.calls[0]?.[1]?.body)).not.toContain(sessionToken)
  })

  it('sends the detached validated snapshot when input mutates during delayed pairing', async () => {
    const mutableContext = structuredClone(context)
    const input = completeInput({ context: mutableContext })
    let finishPairing: ((value: Response) => void) | undefined
    const fetchMock = vi.fn((request: RequestInfo | URL, _init?: RequestInit) => {
      void _init
      const url = String(request)
      if (url === '/__k8scnvs/cluster-session') {
        return new Promise<Response>((resolve) => { finishPairing = resolve })
      }
      if (url.endsWith('/v1/ai/complete')) return Promise.resolve(response(completionResponse()))
      return Promise.reject(new Error('Unexpected request'))
    })
    vi.stubGlobal('fetch', fetchMock)

    const pending = completeAI(input)
    await vi.waitFor(() => { expect(finishPairing).toBeDefined() })
    input.question = 'Mutated question'
    input.context.resources[0]!.id = 'mutated/identity'
    input.context.resources[0]!.desired!.data = { greeting: 'MUTATED-CONTEXT-CANARY' }
    finishPairing!(response(pairingResponse()))

    await expect(pending).resolves.toMatchObject({ jobId })
    expect(requestBody(fetchMock, 1)).toEqual({
      version: 1,
      jobId,
      operation: 'ai.complete',
      question: 'Why did the replicas change?',
      consent: true,
      context: { ...context, telemetry: [] },
    })
    expect(String(fetchMock.mock.calls[1]?.[1]?.body)).not.toContain('MUTATED-CONTEXT-CANARY')
  })

  it.each([
    ['missing consent', { consent: false }],
    ['non-boolean consent', { consent: 'true' as unknown as boolean }],
    ['a blank question', { question: ' \n\t ' }],
    ['an oversized ASCII question', { question: 'x'.repeat(2049) }],
    ['an oversized UTF-8 question', { question: '🙂'.repeat(513) }],
  ])('rejects %s before any fetch', async (_name, override) => {
    const fetchMock = stubFetch()

    const error = await completeAI(completeInput(override)).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'AI_INVALID_REQUEST', retryable: false })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    ['2,001 ASCII characters', 'x'.repeat(2001)],
    ['2,048 ASCII bytes', 'x'.repeat(2048)],
    ['2,048 UTF-8 bytes', '🙂'.repeat(512)],
  ])('accepts a question at the UTF-8 boundary: %s', async (_name, question) => {
    cachePairing()
    const fetchMock = stubFetch(response(completionResponse()))

    await expect(completeAI(completeInput({ question }))).resolves.toMatchObject({ jobId })
    expect(requestBody(fetchMock, 0)).toMatchObject({ question })
  })

  it.each([
    ['sensitive text', `pass\u200Bword ${canary}`],
    ['a PEM key', `-----BEGIN PRIVATE KEY-----\n${canary}`],
    ['a plain manifest', `apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: embedded\ndata:\n  note: ${canary}`],
    ['JSON Unicode escapes', '{"\\u0061piVersion":"v1","\\u006bind":"\\u0053ecret","stringData":{"note":"ESCAPED-QUESTION-CANARY"}}'],
    ['YAML Unicode escapes', '"\\u0061piVersion": v1\n"\\u006bind": "\\u0053ecret"\nstringData:\n  note: ESCAPED-QUESTION-CANARY'],
  ])('rejects a question containing %s before transport', async (_name, question) => {
    const fetchMock = stubFetch()

    const error = await completeAI(completeInput({ question })).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'AI_INVALID_REQUEST', retryable: false })
    expect(exposedError(error)).not.toContain(canary)
    expect(exposedError(error)).not.toContain('ESCAPED-QUESTION-CANARY')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('has no API key input and rejects an injected key before fetch', async () => {
    const fetchMock = stubFetch()
    const input = { ...completeInput(), apiKey: canary } as unknown as AICompletionInput

    const error = await completeAI(input).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'AI_INVALID_REQUEST', retryable: false })
    expect(exposedError(error)).not.toContain(canary)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(window.localStorage.length).toBe(0)
    expect(window.sessionStorage.length).toBe(0)
  })

  it('rejects an unsafe raw context shape before fetch', async () => {
    const fetchMock = stubFetch()
    const unsafe = {
      resources: [{
        ...context.resources[0]!,
        desired: {
          ...context.resources[0]!.desired!,
          metadata: {
            name: 'settings',
            namespace: 'default',
            annotations: { note: `password ${canary}` },
          },
        },
      }],
    }

    const error = await completeAI(completeInput({ context: unsafe })).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'AI_INVALID_REQUEST', retryable: false })
    expect(exposedError(error)).not.toContain(canary)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    'nested annotations',
    'nested status',
    'nested managedFields',
    'a fullwidth sensitive key',
    'a zero-width sensitive value',
    'an escaped embedded manifest',
    'a non-canonical identity',
    'observed payload without observation',
  ])('rejects direct DTO bypass through %s before fetch', async (bypass) => {
    const fetchMock = stubFetch()
    const invalid = structuredClone(context)
    const resource = invalid.resources[0]!
    const desired = resource.desired!
    switch (bypass) {
      case 'nested annotations':
        desired.spec = { template: { metadata: { annotations: { note: 'DIRECT-BYPASS-CANARY' } } } }
        break
      case 'nested status':
        desired.spec = { template: { status: { note: 'DIRECT-BYPASS-CANARY' } } }
        break
      case 'nested managedFields':
        desired.spec = { template: { metadata: { managedFields: [{ note: 'DIRECT-BYPASS-CANARY' }] } } }
        break
      case 'a fullwidth sensitive key':
        desired.spec = { 'ｐａｓｓｗｏｒｄ': 'DIRECT-BYPASS-CANARY' }
        break
      case 'a zero-width sensitive value':
        desired.data = { greeting: 'pass\u200Bword DIRECT-BYPASS-CANARY' }
        break
      case 'an escaped embedded manifest':
        desired.data = {
          greeting: '{"\\u0061piVersion":"v1","\\u006bind":"\\u0053ecret","stringData":{"note":"DIRECT-BYPASS-CANARY"}}',
        }
        break
      case 'a non-canonical identity':
        resource.id = 'apps/ConfigMap/default/settings'
        break
      case 'observed payload without observation':
        resource.observed = structuredClone(desired)
        break
    }

    const error = await completeAI(completeInput({ context: invalid })).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'AI_INVALID_REQUEST', retryable: false })
    expect(exposedError(error)).not.toContain('DIRECT-BYPASS-CANARY')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('enforces resource, telemetry, point, and serialized context caps before fetch', async () => {
    const fetchMock = stubFetch()
    const resource = context.resources[0]!
    const tooManyResources = { resources: Array.from({ length: 9 }, () => resource) }
    const tooLarge = {
      resources: [{
        ...resource,
        desired: {
          ...resource.desired!,
          data: { large: 'x'.repeat(64 * 1024) },
        },
      }],
    }
    const telemetry = {
      provider: 'prometheus' as const,
      metric: '',
      labels: {},
      points: [],
    }
    const tooMuchTelemetry = {
      resources: [],
      telemetry: Array.from({ length: 9 }, () => telemetry),
    }
    const tooManyPoints = {
      resources: [],
      telemetry: [{
        ...telemetry,
        points: Array.from({ length: 4 }, () => ({ timestamp: '2026-12-06T12:00:00Z', value: '1' })),
      }],
    }

    for (const invalid of [tooManyResources, tooLarge, tooMuchTelemetry, tooManyPoints]) {
      const error = await completeAI(completeInput({ context: invalid })).catch((reason: unknown) => reason)
      expect(error).toMatchObject({ code: 'AI_INVALID_REQUEST', retryable: false })
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    ['the job ID', { jobId: '22222222-2222-4222-8222-222222222222' }],
    ['the status', { status: 'partial' }],
    ['the provider', { provider: canary }],
    ['a blank model', { model: '' }],
    ['the processing', { processing: 'unknown' }],
    ['a non-string answer', { answer: 42 }],
    ['an answer over 64 KiB', { answer: '🙂'.repeat(16_385) }],
    ['verification', { verification: 'verified' }],
    ['an extra response field', { destination: canary }],
  ])('rejects invalid completion %s without reflecting it', async (_name, override) => {
    cachePairing()
    stubFetch(response(completionResponse(override)))

    const error = await completeAI(completeInput()).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE', retryable: false })
    expect(exposedError(error)).not.toContain(canary)
  })
})

describe('AI failures, limits, cancellation, and re-pairing', () => {
  it('uses safe nested errors and never exposes a raw provider body or URL', async () => {
    cachePairing()
    stubFetch(response({
      jobId,
      status: 'failed',
      error: {
        code: 'AI_UNAVAILABLE',
        message: `https://provider.invalid/${canary}`,
        retryable: true,
      },
    }, 503))

    const error = await completeAI(completeInput()).catch((reason: unknown) => reason)

    expect(error).toMatchObject({
      code: 'AI_UNAVAILABLE',
      message: 'The local cluster helper could not complete the request.',
      retryable: true,
    })
    expect(exposedError(error)).not.toContain(canary)
    expect(exposedError(error)).not.toContain('provider.invalid')
  })

  it('enforces the 1 MiB helper JSON cap and JSON content type', async () => {
    cachePairing()
    const oversized = response(configuredStatus())
    oversized.headers.set('Content-Length', String(1024 * 1024 + 1))
    stubFetch(oversized)
    await expect(getAIStatus()).rejects.toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })

    cachePairing()
    stubFetch(response(configuredStatus(), 200, 'text/plain'))
    await expect(getAIStatus()).rejects.toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
  })

  it('times out status after ten seconds and completion after 35 seconds', async () => {
    cachePairing()
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})))

    const statusPending = getAIStatus().catch((reason: unknown) => reason)
    await vi.advanceTimersByTimeAsync(10_000)
    await expect(statusPending).resolves.toMatchObject({ code: 'CLUSTER_TIMEOUT', retryable: true })

    const completePending = completeAI(completeInput()).catch((reason: unknown) => reason)
    await vi.advanceTimersByTimeAsync(35_000)
    await expect(completePending).resolves.toMatchObject({ code: 'CLUSTER_TIMEOUT', retryable: true })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does not issue completion or live disconnect when completion is pre-aborted', async () => {
    cachePairing()
    const controller = new AbortController()
    controller.abort()
    const fetchMock = stubFetch(response(completionResponse()), response({ status: 'disconnected' }))

    const error = await completeAI(completeInput(), controller.signal).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ name: 'AbortError' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('aborts only the completion request without a global disconnect or sensitive reflection', async () => {
    const controller = new AbortController()
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/__k8scnvs/cluster-session') return response(pairingResponse())
      if (url.endsWith('/v1/ai/complete')) {
        controller.abort()
        throw new DOMException(`Aborted ${canary} ${sessionToken}`, 'AbortError')
      }
      throw new Error('Unexpected request')
    })
    vi.stubGlobal('fetch', fetchMock)

    const error = await completeAI(completeInput(), controller.signal).catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(DOMException)
    expect(error).toMatchObject({ name: 'AbortError' })
    expect(exposedError(error)).not.toContain(canary)
    expect(exposedError(error)).not.toContain(sessionToken)
    expect(fetchMock.mock.calls.filter((call) => String(call[0]).endsWith('/v1/ai/complete'))).toHaveLength(1)
    expect(fetchMock.mock.calls.filter((call) => String(call[0]).endsWith('/v1/cluster/disconnect'))).toHaveLength(0)
  })

  it('keeps unrelated and replacement jobs alive when an AI completion abort races them', async () => {
    cachePairing()
    const firstController = new AbortController()
    const replacementController = new AbortController()
    const telemetry = deferred<Response>()
    const replacement = deferred<Response>()
    let replacementRequested = false
    let watchCancelled = false
    let watchStream!: ReadableStreamDefaultController<Uint8Array>
    const stream = new ReadableStream<Uint8Array>({
      start(controller) { watchStream = controller },
      cancel() { watchCancelled = true },
    })
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/v1/cluster/watch')) {
        return Promise.resolve(new Response(stream, {
          headers: { 'Content-Type': 'application/x-ndjson' },
        }))
      }
      if (url.endsWith('/v1/telemetry/query')) return telemetry.promise
      if (url.endsWith('/v1/ai/complete')) {
        const body = JSON.parse(String(init?.body)) as { jobId: string }
        if (body.jobId === 'replacement-ai') {
          replacementRequested = true
          return replacement.promise
        }
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('AI request aborted', 'AbortError'))
          }, { once: true })
        })
      }
      if (url.endsWith('/v1/cluster/disconnect')) {
        replacementController.abort()
        telemetry.reject(new DOMException('Session disconnected', 'AbortError'))
        watchStream.error(new DOMException('Session disconnected', 'AbortError'))
        return Promise.resolve(response({ status: 'disconnected' }))
      }
      return Promise.reject(new Error('Unexpected request'))
    })
    vi.stubGlobal('fetch', fetchMock)

    const watch = watchCluster({
      jobId: 'unrelated-watch',
      kubeconfig: 'unrelated-kubeconfig',
      context: 'selected-context',
      resourceVersions: {},
    }, vi.fn()).catch((reason: unknown) => reason)
    const query = requestTelemetry('telemetry.query', {
      version: 1,
      jobId: 'unrelated-telemetry',
      operation: 'telemetry.query',
      provider: 'prometheus',
      query: 'up',
      rangeSeconds: 60,
      stepSeconds: 15,
    }).catch((reason: unknown) => reason)
    const first = completeAI(completeInput({ jobId: 'first-ai' }), firstController.signal)
      .catch((reason: unknown) => reason)
    await vi.waitFor(() => {
      expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/v1/ai/complete'))).toBe(true)
    })

    firstController.abort()
    const replaced = completeAI(completeInput({ jobId: 'replacement-ai' }), replacementController.signal)
      .catch((reason: unknown) => reason)
    await expect(first).resolves.toMatchObject({ name: 'AbortError' })
    await vi.waitFor(() => { expect(replacementRequested).toBe(true) })
    replacement.resolve(response(completionResponse({ jobId: 'replacement-ai' })))
    telemetry.resolve(response({ jobId: 'unrelated-telemetry', status: 'complete' }))
    watchStream.close()

    await expect(replaced).resolves.toMatchObject({ jobId: 'replacement-ai', status: 'complete' })
    await expect(query).resolves.toMatchObject({ jobId: 'unrelated-telemetry', status: 'complete' })
    await expect(watch).resolves.toBeUndefined()
    expect(watchCancelled).toBe(false)
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/v1/cluster/disconnect'))).toHaveLength(0)
  })

  it('does not disconnect status on abort', async () => {
    cachePairing()
    const controller = new AbortController()
    const fetchMock = vi.fn(async () => {
      controller.abort()
      throw new DOMException('Aborted', 'AbortError')
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(getAIStatus(controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('clears auth pairing and re-pairs only on the next explicit AI request', async () => {
    cachePairing()
    const replacementToken = 'fedcba9876543210fedcba9876543210'
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({
        status: 'failed',
        error: { code: 'SESSION_EXPIRED', message: canary, retryable: false },
      }, 403))
      .mockResolvedValueOnce(response(pairingResponse(replacementToken)))
      .mockResolvedValueOnce(response(configuredStatus()))
    vi.stubGlobal('fetch', fetchMock)

    const error = await getAIStatus().catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'SESSION_EXPIRED' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(window.sessionStorage.getItem(storageKey)).toBeNull()

    await getAIStatus()

    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(fetchMock.mock.calls[1]?.[0]).toBe('/__k8scnvs/cluster-session')
    expect(fetchMock.mock.calls[2]?.[1]).toMatchObject({
      headers: { 'X-K8scnvs-Session': replacementToken },
    })
  })
})
