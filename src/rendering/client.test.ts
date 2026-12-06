import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  checkHelperHealth,
  HelperError,
  renderWithHelper,
  resetHelperPairingForTests,
} from './client'

const jobId = '11111111-1111-4111-8111-111111111111'
const sessionToken = '0123456789abcdef0123456789abcdef'
const helperUrl = 'http://127.0.0.1:43123'
const storageKey = 'kubecanvas-helper-session-v1'
const files = [{ path: 'chart/Chart.yaml', source: 'name: chart-source-canary\n' }]
const helm = {
  root: 'chart',
  releaseName: 'release',
  namespace: 'default',
  kubeVersion: '1.34.0',
  apiVersions: ['apps/v1'],
  valuesFiles: ['values.yaml'],
}
const kustomize = { root: 'overlays/default' }

function pairingResponse() {
  return { origin: window.location.origin, url: helperUrl, sessionToken }
}

function renderResult(tool: 'helm' | 'kustomize' = 'helm') {
  return {
    jobId,
    status: 'complete',
    documents: [{ fileName: 'chart/templates/web.yaml', source: 'kind: Pod\n' }],
    warnings: [{ code: 'VALUES_WARNING', message: 'A safe warning.' }],
    provenance: { tool, version: '1.0.0', rendered: true },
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

beforeEach(() => {
  resetHelperPairingForTests()
  window.sessionStorage.clear()
  window.localStorage.clear()
  vi.spyOn(window.crypto, 'randomUUID').mockReturnValue(jobId)
})

afterEach(() => {
  vi.useRealTimers()
  resetHelperPairingForTests()
  window.sessionStorage.clear()
  window.localStorage.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('helper pairing', () => {
  it('fails closed with the stable unavailable error when pairing is missing', async () => {
    const fetchMock = stubFetch(response('missing source canary', 404))

    const error = await renderWithHelper({ files, helm }).catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(HelperError)
    expect(error).toMatchObject({
      code: 'HELPER_UNAVAILABLE',
      message: 'Local rendering helper is unavailable. Start KubeCanvas with the helper enabled.',
      retryable: true,
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith('/__kubecanvas/helper-session', {
      method: 'GET',
      credentials: 'same-origin',
      signal: expect.any(AbortSignal),
    })
  })

  it.each([
    ['a remote URL', { ...pairingResponse(), url: 'https://127.0.0.1:43123' }],
    ['a non-loopback URL', { ...pairingResponse(), url: 'http://localhost:43123' }],
    ['a URL with credentials', { ...pairingResponse(), url: 'http://user@127.0.0.1:43123' }],
    ['a URL with a path', { ...pairingResponse(), url: 'http://127.0.0.1:43123/helper' }],
    ['a URL with a query', { ...pairingResponse(), url: 'http://127.0.0.1:43123?token=bad' }],
    ['a URL without a port', { ...pairingResponse(), url: 'http://127.0.0.1' }],
    ['a different origin', { ...pairingResponse(), origin: 'https://example.test' }],
    ['a short token', { ...pairingResponse(), sessionToken: 'too-short' }],
  ])('rejects malformed pairing with %s', async (_name, pairing) => {
    const fetchMock = stubFetch(response(pairing))

    const error = await renderWithHelper({ files, kustomize }).catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(HelperError)
    expect(error).toMatchObject({ code: 'HELPER_UNAVAILABLE', retryable: true })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('caches validated pairing only in sessionStorage and never in localStorage', async () => {
    const fetchMock = stubFetch(response(pairingResponse()), response(renderResult()))

    await renderWithHelper({ files, helm })

    expect(JSON.parse(window.sessionStorage.getItem(storageKey) ?? 'null')).toEqual(pairingResponse())
    expect(window.localStorage.getItem(storageKey)).toBeNull()
    expect(fetchMock.mock.calls.flat().every((value) => typeof value !== 'string' || !value.includes(sessionToken))).toBe(true)
  })
})

describe('response streaming and deadlines', () => {
  it('uses body readers instead of response.json for pairing, render, and error bodies', async () => {
    const pairing = response(pairingResponse())
    const rendered = response(renderResult())
    const failed = response({
      jobId,
      status: 'failed',
      error: { code: 'RENDER_FAILED', message: 'Do not display', retryable: false },
    }, 422)
    const pairingJson = vi.spyOn(pairing, 'json')
    const renderedJson = vi.spyOn(rendered, 'json')
    const failedJson = vi.spyOn(failed, 'json')
    stubFetch(pairing, rendered, failed)

    await renderWithHelper({ files, helm })
    const error = await renderWithHelper({ files, helm }).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'RENDER_FAILED' })
    expect(pairingJson).not.toHaveBeenCalled()
    expect(renderedJson).not.toHaveBeenCalled()
    expect(failedJson).not.toHaveBeenCalled()
  })

  it('rejects an over-limit pairing Content-Length before parsing', async () => {
    const pairing = response(pairingResponse())
    pairing.headers.set('Content-Length', String(64 * 1024 + 1))
    const fetchMock = stubFetch(pairing)

    const error = await renderWithHelper({ files, helm }).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'HELPER_OUTPUT_TOO_LARGE' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('rejects an over-limit error Content-Length without exposing raw text', async () => {
    const failed = response({
      jobId,
      status: 'failed',
      error: { code: 'RENDER_FAILED', message: 'secret-error-body', retryable: false },
    }, 422)
    failed.headers.set('Content-Length', String(64 * 1024 + 1))
    stubFetch(response(pairingResponse()), failed)

    const error = await renderWithHelper({ files, helm }).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'HELPER_OUTPUT_TOO_LARGE' })
    expect(JSON.stringify(error)).not.toContain('secret-error-body')
  })

  it('rejects an over-limit render Content-Length', async () => {
    const rendered = response(renderResult())
    rendered.headers.set('Content-Length', String(9 * 1024 * 1024 + 1))
    stubFetch(response(pairingResponse()), rendered)

    const error = await renderWithHelper({ files, helm }).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'HELPER_OUTPUT_TOO_LARGE' })
  })

  it('cancels an actual chunked render stream when its bytes exceed 9 MiB', async () => {
    let cancelled = false
    let pulls = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1
        if (pulls === 1) {
          controller.enqueue(new Uint8Array(6 * 1024 * 1024))
        } else if (pulls === 2) {
          controller.enqueue(new Uint8Array(3 * 1024 * 1024 + 1))
          return new Promise<void>(() => {})
        }
        return undefined
      },
      cancel() {
        cancelled = true
      },
    })
    const rendered = new Response(stream, { headers: { 'Content-Type': 'application/json' } })
    const renderedJson = vi.spyOn(rendered, 'json')
    stubFetch(response(pairingResponse()), rendered)

    const error = await renderWithHelper({ files, helm }).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'HELPER_OUTPUT_TOO_LARGE' })
    expect(cancelled).toBe(true)
    expect(pulls).toBe(2)
    expect(renderedJson).not.toHaveBeenCalled()
  })

  it.each([
    ['pairing', () => [new Response(null)], 'HELPER_UNAVAILABLE'],
    ['render', () => [response(pairingResponse()), new Response(null)], 'HELPER_INVALID_RESPONSE'],
    ['error', () => [response(pairingResponse()), new Response(null, { status: 422 })], 'HELPER_REQUEST_FAILED'],
  ])('handles a null %s body safely', async (_name, responses, code) => {
    stubFetch(...responses())

    const error = await renderWithHelper({ files, helm }).catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(HelperError)
    expect(error).toMatchObject({ code })
  })

  it('times out pairing after 10 seconds without retrying or hanging', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn(() => new Promise<Response>(() => {}))
    vi.stubGlobal('fetch', fetchMock)

    const pending = renderWithHelper({ files, helm }).catch((reason: unknown) => reason)
    await vi.advanceTimersByTimeAsync(10_000)
    const error = await Promise.race([pending, Promise.resolve('still pending')])

    expect(error).toMatchObject({ code: 'HELPER_TIMEOUT', retryable: true })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('times out render body streaming after 15 seconds and cancels the reader', async () => {
    vi.useFakeTimers()
    window.sessionStorage.setItem(storageKey, JSON.stringify(pairingResponse()))
    let cancelled = false
    const stream = new ReadableStream<Uint8Array>({
      cancel() {
        cancelled = true
      },
    })
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response(stream))
    vi.stubGlobal('fetch', fetchMock)

    const pending = renderWithHelper({ files, helm }).catch((reason: unknown) => reason)
    await vi.advanceTimersByTimeAsync(15_000)
    const error = await Promise.race([pending, Promise.resolve('still pending')])

    expect(error).toMatchObject({ code: 'HELPER_TIMEOUT', retryable: true })
    expect(cancelled).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('helper requests', () => {
  it('generates a UUID and sends the exact Helm envelope and options without caller URLs', async () => {
    const fetchMock = stubFetch(response(pairingResponse()), response(renderResult()))
    const input = { files, helm, url: 'https://attacker.invalid/render' }

    const result = await renderWithHelper(input)

    expect(window.crypto.randomUUID).toHaveBeenCalledTimes(1)
    expect(result).toEqual(renderResult())
    expect(fetchMock.mock.calls[1]?.[0]).toBe(`${helperUrl}/v1/render/helm`)
    expect(requestBody(fetchMock, 1)).toEqual({
      version: 1,
      jobId,
      operation: 'helm.render',
      files,
      helm,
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

  it('sends the exact Kustomize envelope and supports an explicit job ID', async () => {
    const explicitJobId = '22222222-2222-4222-8222-222222222222'
    const fetchMock = stubFetch(
      response(pairingResponse()),
      response({ ...renderResult('kustomize'), jobId: explicitJobId }),
    )

    await renderWithHelper({ jobId: explicitJobId, files, kustomize })

    expect(fetchMock.mock.calls[1]?.[0]).toBe(`${helperUrl}/v1/render/kustomize`)
    expect(requestBody(fetchMock, 1)).toEqual({
      version: 1,
      jobId: explicitJobId,
      operation: 'kustomize.render',
      files,
      kustomize,
    })
  })

  it('allows repeated health checks without repeating pairing or render requests', async () => {
    const fetchMock = stubFetch(
      response(pairingResponse()),
      response({ status: 'ok' }),
      response({ status: 'ok' }),
    )

    await checkHelperHealth()
    await checkHelperHealth()

    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/__kubecanvas/helper-session')
    expect(fetchMock.mock.calls[1]?.[0]).toBe(`${helperUrl}/v1/health`)
    expect(fetchMock.mock.calls[2]?.[0]).toBe(`${helperUrl}/v1/health`)
    expect(requestBody(fetchMock, 1)).toEqual({ version: 1 })
    expect(requestBody(fetchMock, 2)).toEqual({ version: 1 })
  })

  it('clears a stored pairing after an auth failure and re-pairs only on the next explicit render', async () => {
    window.sessionStorage.setItem(storageKey, JSON.stringify(pairingResponse()))
    const replacementToken = 'fedcba9876543210fedcba9876543210'
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({
        jobId,
        status: 'failed',
        error: { code: 'SESSION_EXPIRED', message: 'Stale session', retryable: false },
      }, 403))
      .mockResolvedValueOnce(response({ ...pairingResponse(), sessionToken: replacementToken }))
      .mockResolvedValueOnce(response(renderResult()))
    vi.stubGlobal('fetch', fetchMock)

    const error = await renderWithHelper({ files, helm }).catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(HelperError)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(window.sessionStorage.getItem(storageKey)).toBeNull()

    await renderWithHelper({ files, helm })

    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(fetchMock.mock.calls[1]?.[0]).toBe('/__kubecanvas/helper-session')
    expect(fetchMock.mock.calls[2]?.[1]).toMatchObject({
      headers: { 'X-KubeCanvas-Session': replacementToken },
    })
  })

  it('clears a stored pairing after a network failure without automatically retrying render', async () => {
    window.sessionStorage.setItem(storageKey, JSON.stringify(pairingResponse()))
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError('Connection failed'))
      .mockResolvedValueOnce(response(pairingResponse()))
      .mockResolvedValueOnce(response(renderResult()))
    vi.stubGlobal('fetch', fetchMock)

    const error = await renderWithHelper({ files, helm }).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'HELPER_REQUEST_FAILED' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(window.sessionStorage.getItem(storageKey)).toBeNull()

    await renderWithHelper({ files, helm })

    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(fetchMock.mock.calls[1]?.[0]).toBe('/__kubecanvas/helper-session')
  })

  it.each([401, 403])('reports health auth status %s as unavailable and clears stale pairing', async (status) => {
    window.sessionStorage.setItem(storageKey, JSON.stringify(pairingResponse()))
    const fetchMock = stubFetch(response({
      jobId,
      status: 'failed',
      error: { code: 'SESSION_EXPIRED', message: 'Do not display', retryable: false },
    }, status))

    const error = await checkHelperHealth().catch((reason: unknown) => reason)

    expect(error).toMatchObject({
      code: 'HELPER_UNAVAILABLE',
      message: 'Local rendering helper is unavailable. Start KubeCanvas with the helper enabled.',
      retryable: true,
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(window.sessionStorage.getItem(storageKey)).toBeNull()
  })

  it('reports health network failure as unavailable and clears stale pairing', async () => {
    window.sessionStorage.setItem(storageKey, JSON.stringify(pairingResponse()))
    const fetchMock = vi.fn().mockRejectedValueOnce(new TypeError('Connection failed'))
    vi.stubGlobal('fetch', fetchMock)

    const error = await checkHelperHealth().catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'HELPER_UNAVAILABLE', retryable: true })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(window.sessionStorage.getItem(storageKey)).toBeNull()
  })

  it.each([
    ['a mismatched job ID', { ...renderResult(), jobId: 'different-job' }],
    ['a non-complete status', { ...renderResult(), status: 'partial' }],
    ['a non-string source', { ...renderResult(), documents: [{ fileName: 'pod.yaml', source: 42 }] }],
    ['a URL document name', { ...renderResult(), documents: [{ fileName: 'https://example.test/pod.yaml', source: '' }] }],
    ['false rendered provenance', { ...renderResult(), provenance: { tool: 'helm', version: '1.0.0', rendered: false } }],
    ['wrong tool provenance', { ...renderResult(), provenance: { tool: 'kustomize', version: '1.0.0', rendered: true } }],
    ['an empty provenance version', { ...renderResult(), provenance: { tool: 'helm', version: '', rendered: true } }],
    ['malformed warnings', { ...renderResult(), warnings: [{ code: 42, message: 'bad' }] }],
    ['a malformed warning code', { ...renderResult(), warnings: [{ code: 'bad-code', message: 'bad' }] }],
    ['a malformed provenance version', { ...renderResult(), provenance: { tool: 'helm', version: 'v 1.0', rendered: true } }],
    ['leading provenance punctuation', { ...renderResult(), provenance: { tool: 'helm', version: '.1.0', rendered: true } }],
  ])('rejects malformed render responses with %s', async (_name, body) => {
    stubFetch(response(pairingResponse()), response(body))

    const error = await renderWithHelper({ files, helm }).catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(HelperError)
    expect(error).toMatchObject({ code: 'HELPER_INVALID_RESPONSE', retryable: false })
  })

  it('rejects a malformed warning code without reflecting its Secret canary', async () => {
    const secret = 'warning-code-secret-canary'
    stubFetch(response(pairingResponse()), response({
      ...renderResult(),
      warnings: [{ code: secret, message: 'Safe warning' }],
    }))

    const error = await renderWithHelper({ files, helm }).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'HELPER_INVALID_RESPONSE' })
    expect(JSON.stringify(error)).not.toContain(secret)
  })

  it.each([
    ['more than 200 documents', () => Array.from({ length: 201 }, (_, index) => ({ fileName: `doc-${index}.yaml`, source: '' }))],
    ['a document over 1 MiB', () => [{ fileName: 'large.yaml', source: 'a'.repeat(1024 * 1024 + 1) }]],
    ['more than 8 MiB total', () => Array.from({ length: 9 }, (_, index) => ({
      fileName: `large-${index}.yaml`,
      source: 'a'.repeat(1024 * 1024),
    }))],
  ])('rejects output limits with %s', async (_name, documents) => {
    stubFetch(response(pairingResponse()), response({ ...renderResult(), documents: documents() }))

    const error = await renderWithHelper({ files, helm }).catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(HelperError)
    expect(error).toMatchObject({ code: 'HELPER_OUTPUT_TOO_LARGE', retryable: false })
  })

  it.each([
    ['more than 32 warnings', {
      ...renderResult(),
      warnings: Array.from({ length: 33 }, () => ({ code: 'VALUES_WARNING', message: 'Warning' })),
    }],
    ['a warning message over 512 characters', {
      ...renderResult(),
      warnings: [{ code: 'VALUES_WARNING', message: 'x'.repeat(513) }],
    }],
    ['a document name over 1024 characters', {
      ...renderResult(),
      documents: [{ fileName: 'x'.repeat(1025), source: '' }],
    }],
  ])('rejects oversized response metadata with %s', async (_name, body) => {
    stubFetch(response(pairingResponse()), response(body))

    const error = await renderWithHelper({ files, helm }).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'HELPER_OUTPUT_TOO_LARGE' })
  })

  it('does not expose helper raw text, source, response messages, or session tokens in errors', async () => {
    const secret = 'helper-response-secret-canary'
    const sensitiveFiles = [{ path: 'secret.yaml', source: `token: ${secret}` }]
    stubFetch(
      response(pairingResponse()),
      response({
        jobId,
        status: 'failed',
        error: { code: 'RENDER_FAILED', message: `Failed ${secret} ${sessionToken}`, retryable: true },
      }, 422),
    )

    const error = await renderWithHelper({ files: sensitiveFiles, helm }).catch((reason: unknown) => reason)
    const exposed = `${String(error)}\n${JSON.stringify(error)}`

    expect(error).toBeInstanceOf(HelperError)
    expect(error).toMatchObject({ code: 'RENDER_FAILED', retryable: true })
    expect(exposed).not.toContain(secret)
    expect(exposed).not.toContain(sessionToken)
    expect(exposed).not.toContain('secret.yaml')
  })

  it.each(['REMOTE_DEPENDENCIES_NOT_DOWNLOADED', 'NOT_DOWNLOADED_REMOTE_BASE'])(
    'uses the browser-owned remote content message for %s',
    async (code) => {
      const secret = 'remote-helper-message-secret'
      stubFetch(response(pairingResponse()), response({
        jobId,
        status: 'failed',
        error: { code, message: `Remote URL and ${secret} ${sessionToken}`, retryable: false },
      }))

      const error = await renderWithHelper({ files, kustomize }).catch((reason: unknown) => reason)
      const exposed = `${String(error)}\n${JSON.stringify(error)}`

      expect(error).toBeInstanceOf(HelperError)
      expect(error).toMatchObject({
        code,
        message: 'Remote dependencies or bases were not downloaded. Provide local vendored content and render again.',
        retryable: false,
      })
      expect(exposed).not.toContain(secret)
      expect(exposed).not.toContain(sessionToken)
    },
  )

  it('cancels by job ID on AbortError, rethrows a safe AbortError, and never retries render', async () => {
    const controller = new AbortController()
    const secret = 'abort-source-secret-canary'
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/__kubecanvas/helper-session') return response(pairingResponse())
      if (url.endsWith('/v1/render/helm')) {
        controller.abort()
        throw new DOMException(`Aborted ${secret} ${sessionToken}`, 'AbortError')
      }
      if (url.endsWith('/v1/jobs/cancel')) return response({ status: 'cancelled' })
      throw new Error('Unexpected request')
    })
    vi.stubGlobal('fetch', fetchMock)

    const error = await renderWithHelper({
      files: [{ path: 'secret.yaml', source: secret }],
      helm,
    }, controller.signal).catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(DOMException)
    expect(error).toMatchObject({ name: 'AbortError' })
    expect((error as DOMException).message).not.toContain(secret)
    expect((error as DOMException).message).not.toContain(sessionToken)
    expect(fetchMock.mock.calls.filter((call) => String(call[0]).endsWith('/v1/render/helm'))).toHaveLength(1)
    expect(fetchMock.mock.calls[2]?.[0]).toBe(`${helperUrl}/v1/jobs/cancel`)
    expect(requestBody(fetchMock, 2)).toEqual({ version: 1, jobId, operation: 'job.cancel' })
    expect(fetchMock.mock.calls.flat().every((value) => typeof value !== 'string' || !value.includes(sessionToken))).toBe(true)
  })

  it('times out a stalled health request with cached pairing', async () => {
    vi.useFakeTimers()
    window.sessionStorage.setItem(storageKey, JSON.stringify(pairingResponse()))
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})))

    let settled = false
    const pending = checkHelperHealth().catch((reason: unknown) => reason).finally(() => { settled = true })
    await vi.advanceTimersByTimeAsync(10_000)

    expect(settled).toBe(true)
    await expect(pending).resolves.toMatchObject({ code: 'HELPER_TIMEOUT' })
  })

  it('bounds best-effort cancellation instead of awaiting it forever', async () => {
    vi.useFakeTimers()
    const controller = new AbortController()
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/__kubecanvas/helper-session') return response(pairingResponse())
      if (url.endsWith('/v1/render/helm')) {
        controller.abort()
        throw new DOMException('Aborted', 'AbortError')
      }
      if (url.endsWith('/v1/jobs/cancel')) return new Promise<Response>(() => {})
      throw new Error('Unexpected request')
    })
    vi.stubGlobal('fetch', fetchMock)

    let settled = false
    const pending = renderWithHelper({ files, helm }, controller.signal)
      .catch((reason: unknown) => reason)
      .finally(() => { settled = true })
    await vi.advanceTimersByTimeAsync(1_000)

    expect(settled).toBe(true)
    await expect(pending).resolves.toMatchObject({ name: 'AbortError' })
  })
})
