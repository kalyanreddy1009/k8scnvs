// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ClusterError, resetClusterPairingForTests, seedClusterPairingForTests } from '../cluster/client'
import { listTelemetryProviders, queryTelemetry } from './client'
import type { TelemetryQueryInput } from './types'

const jobId = '11111111-1111-4111-8111-111111111111'
const sessionToken = '0123456789abcdef0123456789abcdef'
const clusterUrl = 'http://127.0.0.1:43124'
const storageKey = 'k8scnvs-cluster-session-v1'
const query = 'sum(rate(http_requests_total{service="api"}[5m]))'
const queriedAt = '2026-12-06T12:00:00.000Z'
const instantStart = queriedAt
const rangeStart = '2026-12-06T11:59:30.000Z'
const canary = 'raw-query-and-credential-canary'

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

function instantInput(overrides: Partial<TelemetryQueryInput> = {}): TelemetryQueryInput {
  return {
    provider: 'prometheus',
    query,
    rangeSeconds: 0,
    stepSeconds: 0,
    ...overrides,
  }
}

function rangeInput(overrides: Partial<TelemetryQueryInput> = {}): TelemetryQueryInput {
  return instantInput({ rangeSeconds: 30, stepSeconds: 0, ...overrides })
}

function instantResponse(overrides: Record<string, unknown> = {}) {
  return {
    jobId,
    status: 'complete',
    provider: 'prometheus',
    resultType: 'vector',
    series: [{
      metric: 'http_requests_per_second',
      labels: { service: 'api', code: '200' },
      values: [{ timestamp: queriedAt, value: '12.500' }],
    }],
    warnings: [],
    provenance: { queriedAt, start: instantStart, end: queriedAt, stepSeconds: 0 },
    ...overrides,
  }
}

function matrixPoints(count: number, startMilliseconds = Date.parse(rangeStart)) {
  return Array.from({ length: count }, (_, index) => ({
    timestamp: (startMilliseconds + index) / 1000,
    value: `${index}.25`,
  }))
}

function rangeResponse(overrides: Record<string, unknown> = {}) {
  return {
    ...instantResponse(),
    resultType: 'matrix',
    series: [{
      metric: 'http_requests_per_second',
      labels: { service: 'api' },
      values: matrixPoints(3),
    }],
    provenance: { queriedAt, start: rangeStart, end: queriedAt, stepSeconds: 15 },
    ...overrides,
  }
}

function chunkedJsonResponse(chunks: Uint8Array[], onCancel: () => void = () => {}): Response {
  let index = 0
  return new Response(new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = chunks[index]
      if (chunk) controller.enqueue(chunk)
      else controller.close()
      index += 1
    },
    cancel: onCancel,
  }), { headers: { 'Content-Type': 'application/json' } })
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

describe('telemetry provider discovery', () => {
  it('pairs and sends the exact authenticated providers envelope', async () => {
    const providers = [
      { id: 'prometheus', destination: 'http://127.0.0.1:9090' },
      { id: 'opentelemetry', destination: 'http://127.0.0.1:4318' },
    ]
    const fetchMock = stubFetch(response(pairingResponse()), response({ providers }))

    await expect(listTelemetryProviders()).resolves.toEqual(providers)

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/__k8scnvs/cluster-session')
    expect(fetchMock.mock.calls[1]?.[0]).toBe(`${clusterUrl}/v1/telemetry/providers`)
    expect(requestBody(fetchMock, 1)).toEqual({ version: 1, operation: 'telemetry.providers' })
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-K8scnvs-Session': sessionToken,
      },
    })
    expect(String(fetchMock.mock.calls[1]?.[0])).not.toContain(sessionToken)
    expect(window.localStorage.length).toBe(0)
  })

  it('inherits pairing rejection for credentials in helper URLs', async () => {
    const fetchMock = stubFetch(response({
      ...pairingResponse(),
      url: 'http://user:password@127.0.0.1:43124',
    }))

    const error = await listTelemetryProviders().catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'CLUSTER_UNAVAILABLE', retryable: true })
    expect(exposedError(error)).not.toContain('user:password')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['missing providers', {}],
    ['null providers', { providers: null }],
    ['an unknown provider', { providers: [{ id: 'kiali', destination: 'http://127.0.0.1:20001' }] }],
    ['a missing destination', { providers: [{ id: 'prometheus' }] }],
    ['a non-string destination', { providers: [{ id: 'prometheus', destination: 42 }] }],
    ['an extra root field', { providers: [], query }],
    ['an extra provider field', { providers: [{ id: 'prometheus', destination: 'local', url: clusterUrl }] }],
    ['sensitive destination content', { providers: [{ id: 'prometheus', destination: `${clusterUrl}/?ToKeN=abc` }] }],
  ])('rejects %s without exposing response content', async (_name, body) => {
    cachePairing()
    stubFetch(response(body))

    const error = await listTelemetryProviders().catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(ClusterError)
    expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE', retryable: false })
    expect(exposedError(error)).not.toContain(canary)
  })
})

describe('telemetry query requests and DTOs', () => {
  it('sends the exact instant envelope and returns only typed result fields', async () => {
    cachePairing()
    const fetchMock = stubFetch(response(instantResponse()))

    const result = await queryTelemetry(instantInput())

    expect(window.crypto.randomUUID).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${clusterUrl}/v1/telemetry/query`)
    expect(requestBody(fetchMock, 0)).toEqual({
      version: 1,
      jobId,
      operation: 'telemetry.query',
      provider: 'prometheus',
      query,
      rangeSeconds: 0,
      stepSeconds: 0,
    })
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-K8scnvs-Session': sessionToken,
      },
    })
    expect(result).toEqual(instantResponse())
    expect(result).not.toHaveProperty('query')
    expect(JSON.stringify(result)).not.toContain(query)
  })

  it('honors an explicit job ID and exact range values', async () => {
    cachePairing()
    const explicitJobId = '22222222-2222-4222-8222-222222222222'
    const fetchMock = stubFetch(response({
      ...rangeResponse(),
      jobId: explicitJobId,
      provider: 'opentelemetry',
      provenance: {
        queriedAt,
        start: '2026-12-06T11:00:00Z',
        end: queriedAt,
        stepSeconds: 300,
      },
    }))

    await queryTelemetry(rangeInput({
      jobId: explicitJobId,
      provider: 'opentelemetry',
      rangeSeconds: 3600,
      stepSeconds: 300,
    }))

    expect(requestBody(fetchMock, 0)).toEqual({
      version: 1,
      jobId: explicitJobId,
      operation: 'telemetry.query',
      provider: 'opentelemetry',
      query,
      rangeSeconds: 3600,
      stepSeconds: 300,
    })
  })

  it('normalizes numeric timestamps and preserves exact values including NaN and infinities', async () => {
    cachePairing()
    stubFetch(response(instantResponse({
      series: [{
        metric: 'special_values',
        labels: {},
        values: [
          { timestamp: Date.parse(queriedAt) / 1000, value: 'NaN' },
        ],
      }],
    })))

    const result = await queryTelemetry(instantInput())

    expect(result.series[0]?.values[0]).toEqual({ timestamp: queriedAt, value: 'NaN' })
  })

  it('accepts numeric-string matrix timestamps and retains NaN/Inf strings without conversion', async () => {
    cachePairing()
    const values = ['NaN', 'Inf', '+Inf', '-Inf', '1e-7', '0.000'].map((value, index) => ({
      timestamp: String((Date.parse(rangeStart) + index * 1000) / 1000),
      value,
    }))
    stubFetch(response(rangeResponse({
      series: [{ metric: 'special_values', labels: {}, values }],
    })))

    const result = await queryTelemetry(rangeInput())

    expect(result.series[0]?.values.map((point) => point.value)).toEqual(
      ['NaN', 'Inf', '+Inf', '-Inf', '1e-7', '0.000'],
    )
    expect(result.series[0]?.values[0]?.timestamp).toBe(rangeStart)
    expect(result.series[0]?.values[1]?.timestamp).toBe('2026-12-06T11:59:31.000Z')
  })

  it('accepts an unnamed Prometheus function result without inventing a metric identity', async () => {
    cachePairing()
    stubFetch(response(rangeResponse({
      series: [{
        metric: '',
        labels: { source: 'frontend', destination: 'api', namespace: 'shop' },
        values: matrixPoints(3),
      }],
    })))

    const result = await queryTelemetry(rangeInput())

    expect(result.series[0]?.metric).toBe('')
    expect(result.series[0]?.labels).toEqual({ source: 'frontend', destination: 'api', namespace: 'shop' })
    expect(result.series[0]?.values).toHaveLength(3)
    expect(JSON.stringify(result)).not.toContain(query)
  })

  it('accepts a complete empty result and a partial result with warnings', async () => {
    cachePairing()
    const partial = instantResponse({
      status: 'partial',
      series: [],
      warnings: [{ code: 'PARTIAL_DATA', message: 'One target did not respond.' }],
    })
    stubFetch(response(instantResponse({ series: [] })), response(partial))

    await expect(queryTelemetry(instantInput())).resolves.toMatchObject({ status: 'complete', series: [] })
    await expect(queryTelemetry(instantInput())).resolves.toEqual(partial)
  })

  it('accepts every allowed telemetry label', async () => {
    cachePairing()
    const labels = {
      source: 'api', destination: 'worker', namespace: 'default', service: 'api', code: '200',
      status: 'success', method: 'GET', le: '0.5', quantile: '0.99',
    }
    stubFetch(response(instantResponse({
      series: [{ metric: 'requests', labels, values: [{ timestamp: queriedAt, value: '1' }] }],
    })))

    await expect(queryTelemetry(instantInput())).resolves.toMatchObject({ series: [{ labels }] })
  })

  it.each([
    ['', 0, 0],
    ['   ', 0, 0],
    ['x'.repeat(513), 0, 0],
    ['up\n{service="api"}', 0, 0],
    ['up{token="abc"}', 0, 0],
    [query, 0, 15],
    [query, 15, 15],
    [query, 3601, 15],
    [query, 30, 1],
    [query, 30, 301],
    [query, 30.5, 15],
  ])('rejects an invalid local query/range before fetching: %s %s %s', async (rawQuery, rangeSeconds, stepSeconds) => {
    const fetchMock = stubFetch()

    const error = await queryTelemetry(instantInput({
      query: rawQuery,
      rangeSeconds,
      stepSeconds,
    })).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'TELEMETRY_INVALID_REQUEST', retryable: false })
    if (rawQuery.length > 0) expect(exposedError(error)).not.toContain(rawQuery)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects an invalid local provider or job ID without fetching', async () => {
    const fetchMock = stubFetch()

    const providerError = await queryTelemetry(instantInput({ provider: 'kiali' as 'prometheus' }))
      .catch((reason: unknown) => reason)
    const jobError = await queryTelemetry(instantInput({ jobId: `job-${canary}` }))
      .catch((reason: unknown) => reason)

    expect(providerError).toMatchObject({ code: 'TELEMETRY_INVALID_REQUEST' })
    expect(jobError).toMatchObject({ code: 'TELEMETRY_INVALID_REQUEST' })
    expect(exposedError(jobError)).not.toContain(canary)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('telemetry response validation', () => {
  const requiredFields = ['jobId', 'status', 'provider', 'resultType', 'series', 'warnings', 'provenance'] as const

  it.each(requiredFields)('rejects a missing required result field: %s', async (field) => {
    cachePairing()
    stubFetch(response({ ...instantResponse(), [field]: undefined }))

    const error = await queryTelemetry(instantInput()).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE', retryable: false })
  })

  it.each([
    ['a wrong job ID', { jobId: 'different-job' }],
    ['a wrong provider', { provider: 'opentelemetry' }],
    ['an unknown provider', { provider: 'kiali' }],
    ['an unknown status', { status: 'running' }],
    ['a matrix for an instant query', { resultType: 'matrix' }],
    ['an unknown result type', { resultType: 'scalar' }],
    ['an extra root field', { query }],
    ['an unknown series field', { series: [{ ...instantResponse().series[0], raw: query }] }],
    ['an unknown point field', { series: [{ metric: 'requests', labels: {}, values: [{ timestamp: queriedAt, value: '1', query }] }] }],
    ['an unknown warning field', { warnings: [{ code: 'PARTIAL', message: 'Partial', detail: canary }] }],
    ['an unknown provenance field', { provenance: { ...instantResponse().provenance, query } }],
  ])('rejects %s', async (_name, override) => {
    cachePairing()
    stubFetch(response(instantResponse(override)))

    const error = await queryTelemetry(instantInput()).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
    expect(exposedError(error)).not.toContain(query)
    expect(exposedError(error)).not.toContain(canary)
  })

  it('rejects a vector for a range query', async () => {
    cachePairing()
    stubFetch(response(rangeResponse({ resultType: 'vector' })))

    await expect(queryTelemetry(rangeInput())).rejects.toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
  })

  it.each([
    ['more than 32 series', { series: Array.from({ length: 33 }, (_, index) => ({ metric: `m${index}`, labels: {}, values: [{ timestamp: queriedAt, value: '1' }] })) }],
    ['more than eight warnings', { warnings: Array.from({ length: 9 }, () => ({ code: 'PARTIAL', message: 'Partial' })) }],
    ['an oversized metric', { series: [{ metric: 'm'.repeat(257), labels: {}, values: [{ timestamp: queriedAt, value: '1' }] }] }],
    ['a control in a metric', { series: [{ metric: 'metric\nname', labels: {}, values: [{ timestamp: queriedAt, value: '1' }] }] }],
    ['raw query text in a metric', { series: [{ metric: query, labels: {}, values: [{ timestamp: queriedAt, value: '1' }] }] }],
    ['function syntax in a metric', { series: [{ metric: 'rate(http_requests_total[5m])', labels: {}, values: [{ timestamp: queriedAt, value: '1' }] }] }],
    ['surrounding whitespace in a metric', { series: [{ metric: ' http_requests_total ', labels: {}, values: [{ timestamp: queriedAt, value: '1' }] }] }],
    ['a URL in a metric', { series: [{ metric: clusterUrl, labels: {}, values: [{ timestamp: queriedAt, value: '1' }] }] }],
    ['whitespace in a metric', { series: [{ metric: 'http requests', labels: {}, values: [{ timestamp: queriedAt, value: '1' }] }] }],
    ['label-selector syntax in a metric', { series: [{ metric: 'http_requests{service="api"}', labels: {}, values: [{ timestamp: queriedAt, value: '1' }] }] }],
    ['a digit-prefixed metric', { series: [{ metric: '9http_requests', labels: {}, values: [{ timestamp: queriedAt, value: '1' }] }] }],
    ['a hyphenated metric', { series: [{ metric: 'http-requests', labels: {}, values: [{ timestamp: queriedAt, value: '1' }] }] }],
    ['an unknown label', { series: [{ metric: 'requests', labels: { pod: 'api-123' }, values: [{ timestamp: queriedAt, value: '1' }] }] }],
    ['a non-string label value', { series: [{ metric: 'requests', labels: { code: 200 }, values: [{ timestamp: queriedAt, value: '1' }] }] }],
    ['an oversized label value', { series: [{ metric: 'requests', labels: { service: 'x'.repeat(129) }, values: [{ timestamp: queriedAt, value: '1' }] }] }],
    ['a control in a label value', { series: [{ metric: 'requests', labels: { service: 'api\n' }, values: [{ timestamp: queriedAt, value: '1' }] }] }],
    ['a missing labels record', { series: [{ metric: 'requests', values: [{ timestamp: queriedAt, value: '1' }] }] }],
    ['a non-string value', { series: [{ metric: 'requests', labels: {}, values: [{ timestamp: queriedAt, value: 1 }] }] }],
    ['an oversized value', { series: [{ metric: 'requests', labels: {}, values: [{ timestamp: queriedAt, value: '1'.repeat(129) }] }] }],
    ['a control in a value', { series: [{ metric: 'requests', labels: {}, values: [{ timestamp: queriedAt, value: '1\n2' }] }] }],
    ['a nonnumeric value', { series: [{ metric: 'requests', labels: {}, values: [{ timestamp: queriedAt, value: 'not-a-number' }] }] }],
    ['zero vector points', { series: [{ metric: 'requests', labels: {}, values: [] }] }],
    ['two vector points', { series: [{ metric: 'requests', labels: {}, values: [{ timestamp: queriedAt, value: '1' }, { timestamp: queriedAt, value: '2' }] }] }],
    ['a vector point at the wrong instant', { series: [{ metric: 'requests', labels: {}, values: [{ timestamp: '2026-12-06T11:59:59Z', value: '1' }] }] }],
  ])('rejects %s', async (_name, override) => {
    cachePairing()
    stubFetch(response(instantResponse(override)))

    await expect(queryTelemetry(instantInput())).rejects.toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
  })

  it('enforces the 256-character metric and 128-character label/value limits inclusively', async () => {
    cachePairing()
    stubFetch(response(instantResponse({
      series: [{
        metric: 'm'.repeat(256),
        labels: { service: 's'.repeat(128) },
        values: [{ timestamp: queriedAt, value: '1'.repeat(128) }],
      }],
    })))

    await expect(queryTelemetry(instantInput())).resolves.toMatchObject({
      series: [{ metric: 'm'.repeat(256), labels: { service: 's'.repeat(128) } }],
    })
  })

  it.each(['http_requests_total', ':recording_rule', '_private:rate5m', 'UP'])(
    'preserves valid Prometheus metric-name syntax: %s',
    async (metric) => {
      cachePairing()
      stubFetch(response(instantResponse({
        series: [{ metric, labels: {}, values: [{ timestamp: queriedAt, value: '1' }] }],
      })))

      await expect(queryTelemetry(instantInput())).resolves.toMatchObject({ series: [{ metric }] })
    },
  )

  it.each(['token', 'SECRET', 'Password', 'credential', 'AUTHORIZATION', 'kubeconfig'])(
    'rejects case-insensitive sensitive content: %s',
    async (sensitive) => {
      cachePairing()
      stubFetch(response(instantResponse({
        series: [{ metric: `metric_${sensitive}_data`, labels: {}, values: [{ timestamp: queriedAt, value: '1' }] }],
      })))

      const error = await queryTelemetry(instantInput()).catch((reason: unknown) => reason)

      expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
      expect(exposedError(error)).not.toContain(sensitive)
    },
  )

  it('rejects sensitive label and warning content without reflecting it', async () => {
    cachePairing()
    const secret = `credential-${canary}`
    stubFetch(
      response(instantResponse({
        series: [{ metric: 'requests', labels: { service: secret }, values: [{ timestamp: queriedAt, value: '1' }] }],
      })),
      response(instantResponse({ warnings: [{ code: 'PARTIAL', message: secret }] })),
    )

    const labelError = await queryTelemetry(instantInput()).catch((reason: unknown) => reason)
    const warningError = await queryTelemetry(instantInput()).catch((reason: unknown) => reason)

    expect(labelError).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
    expect(warningError).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
    expect(exposedError(labelError)).not.toContain(canary)
    expect(exposedError(warningError)).not.toContain(canary)
  })

  it.each([
    ['an invalid queriedAt', { queriedAt: 'not-a-time' }],
    ['a numeric start', { start: Date.parse(rangeStart) / 1000 }],
    ['a reversed range', { start: queriedAt, end: rangeStart }],
    ['a range different from the request', { start: '2026-12-06T11:59:00Z' }],
    ['a non-default response step', { stepSeconds: 5 }],
    ['a fractional response step', { stepSeconds: 15.5 }],
  ])('rejects range provenance with %s', async (_name, provenanceOverride) => {
    cachePairing()
    stubFetch(response(rangeResponse({
      provenance: { ...rangeResponse().provenance, ...provenanceOverride },
    })))

    await expect(queryTelemetry(rangeInput())).rejects.toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
  })

  it('rejects instant provenance with a range or nonzero step', async () => {
    cachePairing()
    stubFetch(response(instantResponse({
      provenance: { queriedAt, start: rangeStart, end: queriedAt, stepSeconds: 15 },
    })))

    await expect(queryTelemetry(instantInput())).rejects.toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
  })

  it('accepts explicit range step provenance and preserves a valid RFC3339 offset exactly', async () => {
    cachePairing()
    const timestamp = '2026-12-06T13:00:00.123456789+01:00'
    const body = rangeResponse({
      series: [{ metric: 'requests', labels: {}, values: [{ timestamp, value: '1' }] }],
      provenance: {
        queriedAt,
        start: '2026-12-06T11:59:30.123456789Z',
        end: '2026-12-06T12:00:00.123456789Z',
        stepSeconds: 5,
      },
    })
    stubFetch(response(body))

    const result = await queryTelemetry(rangeInput({ stepSeconds: 5 }))

    expect(result.provenance.stepSeconds).toBe(5)
    expect(result.series[0]?.values[0]?.timestamp).toBe(timestamp)
  })

  it.each([
    ['more than 120 points in one series', [{ metric: 'requests', labels: {}, values: matrixPoints(121) }]],
    ['more than 1000 total points', Array.from({ length: 10 }, (_, seriesIndex) => ({
      metric: `requests_${seriesIndex}`,
      labels: {},
      values: matrixPoints(seriesIndex === 9 ? 101 : 100),
    }))],
    ['an invalid point timestamp', [{ metric: 'requests', labels: {}, values: [{ timestamp: 'not-a-time', value: '1' }] }]],
    ['a point before the provenance range', [{ metric: 'requests', labels: {}, values: [{ timestamp: '2026-12-06T11:59:29Z', value: '1' }] }]],
    ['a point after the provenance range', [{ metric: 'requests', labels: {}, values: [{ timestamp: '2026-12-06T12:00:01Z', value: '1' }] }]],
    ['out-of-order points', [{ metric: 'requests', labels: {}, values: [
      { timestamp: '2026-12-06T11:59:31Z', value: '1' },
      { timestamp: rangeStart, value: '2' },
    ] }]],
    ['duplicate point timestamps', [{ metric: 'requests', labels: {}, values: [
      { timestamp: rangeStart, value: '1' },
      { timestamp: rangeStart, value: '2' },
    ] }]],
  ])('rejects %s', async (_name, series) => {
    cachePairing()
    stubFetch(response(rangeResponse({ series })))

    await expect(queryTelemetry(rangeInput())).rejects.toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
  })
})

describe('telemetry full-precision timestamps', () => {
  it('preserves a sub-millisecond RFC3339Nano instant and its provenance exactly', async () => {
    cachePairing()
    const timestamp = '2026-12-06T12:00:00.0001Z'
    stubFetch(response(instantResponse({
      series: [{ metric: 'requests', labels: {}, values: [{ timestamp, value: '1' }] }],
      provenance: { queriedAt: timestamp, start: timestamp, end: timestamp, stepSeconds: 0 },
    })))

    const result = await queryTelemetry(instantInput())

    expect(result.series[0]?.values[0]?.timestamp).toBe(timestamp)
    expect(result.provenance).toEqual({ queriedAt: timestamp, start: timestamp, end: timestamp, stepSeconds: 0 })
  })

  it('does not treat distinct sub-millisecond instant endpoints as equal', async () => {
    cachePairing()
    const point = '2026-12-06T12:00:00.0002Z'
    stubFetch(response(instantResponse({
      series: [{ metric: 'requests', labels: {}, values: [{ timestamp: point, value: '1' }] }],
      provenance: {
        queriedAt: point,
        start: '2026-12-06T12:00:00.0001Z',
        end: point,
        stepSeconds: 0,
      },
    })))

    await expect(queryTelemetry(instantInput())).rejects.toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
  })

  it('keeps distinct sub-millisecond RFC3339Nano range points ordered and exact', async () => {
    cachePairing()
    const first = '2026-12-06T11:59:30.0001Z'
    const second = '2026-12-06T11:59:30.0002Z'
    stubFetch(response(rangeResponse({
      series: [{ metric: 'requests', labels: {}, values: [
        { timestamp: first, value: '1' },
        { timestamp: second, value: '2' },
      ] }],
      provenance: {
        queriedAt,
        start: '2026-12-06T11:59:30.000000000Z',
        end: '2026-12-06T12:00:00.000000000Z',
        stepSeconds: 15,
      },
    })))

    const result = await queryTelemetry(rangeInput())

    expect(result.series[0]?.values.map((point) => point.timestamp)).toEqual([first, second])
    expect(result.provenance.start).toBe('2026-12-06T11:59:30.000000000Z')
    expect(result.provenance.end).toBe('2026-12-06T12:00:00.000000000Z')
  })

  it('converts numeric-string decimal seconds to ISO without losing nanoseconds', async () => {
    cachePairing()
    const timestamp = '2026-12-06T12:00:00.123456789Z'
    stubFetch(response(instantResponse({
      series: [{ metric: 'requests', labels: {}, values: [{ timestamp: '1796558400.123456789', value: '1' }] }],
      provenance: { queriedAt: timestamp, start: timestamp, end: timestamp, stepSeconds: 0 },
    })))

    const result = await queryTelemetry(instantInput())

    expect(result.series[0]?.values[0]?.timestamp).toBe(timestamp)
  })

  it('uses the actual decimal representation of a numeric sub-millisecond timestamp', async () => {
    cachePairing()
    const timestamp = '2026-12-06T12:00:00.0001Z'
    stubFetch(response(instantResponse({
      series: [{ metric: 'requests', labels: {}, values: [{ timestamp: 1796558400.0001, value: '1' }] }],
      provenance: { queriedAt: timestamp, start: timestamp, end: timestamp, stepSeconds: 0 },
    })))

    const result = await queryTelemetry(instantInput())

    expect(result.series[0]?.values[0]?.timestamp).toBe(timestamp)
  })

  it('keeps numeric decimal range points distinct below one millisecond', async () => {
    cachePairing()
    stubFetch(response(rangeResponse({
      series: [{ metric: 'requests', labels: {}, values: [
        { timestamp: '1796558370.0001', value: '1' },
        { timestamp: '1796558370.0002', value: '2' },
      ] }],
    })))

    const result = await queryTelemetry(rangeInput())

    expect(result.series[0]?.values.map((point) => point.timestamp)).toEqual([
      '2026-12-06T11:59:30.0001Z',
      '2026-12-06T11:59:30.0002Z',
    ])
  })

  it.each([
    ['RFC3339 fractional digits over nine', '2026-12-06T12:00:00.1234567890Z', '2026-12-06T12:00:00.1234567890Z'],
    ['numeric fractional digits over nine', '1796558400.1234567890', '2026-12-06T12:00:00.123Z'],
    ['scientific numeric strings', '1.7965584e9', queriedAt],
    ['scientific numeric values', 1e-7, '1970-01-01T00:00:00.000000100Z'],
  ])('rejects %s instead of guessing', async (_name, timestamp, provenanceTime) => {
    cachePairing()
    stubFetch(response(instantResponse({
      series: [{ metric: 'requests', labels: {}, values: [{ timestamp, value: '1' }] }],
      provenance: { queriedAt: provenanceTime, start: provenanceTime, end: provenanceTime, stepSeconds: 0 },
    })))

    await expect(queryTelemetry(instantInput())).rejects.toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
  })

  it('rejects an impossible RFC3339 calendar date', async () => {
    cachePairing()
    const timestamp = '2026-02-30T00:00:00Z'
    stubFetch(response(instantResponse({
      series: [{ metric: 'requests', labels: {}, values: [{ timestamp, value: '1' }] }],
      provenance: { queriedAt: timestamp, start: timestamp, end: timestamp, stepSeconds: 0 },
    })))

    await expect(queryTelemetry(instantInput())).rejects.toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
  })
})

describe('telemetry streaming, failures, and cancellation', () => {
  it('decodes arbitrary JSON chunks without calling response.json', async () => {
    cachePairing()
    const bytes = new TextEncoder().encode(JSON.stringify(instantResponse()))
    const target = chunkedJsonResponse(Array.from(bytes, (_byte, index) => bytes.slice(index, index + 1)))
    const json = vi.spyOn(target, 'json')
    stubFetch(target)

    await expect(queryTelemetry(instantInput())).resolves.toEqual(instantResponse())
    expect(json).not.toHaveBeenCalled()
  })

  it('rejects malformed JSON without exposing raw response text', async () => {
    cachePairing()
    stubFetch(response(`{"query":${JSON.stringify(query)},"canary":${JSON.stringify(canary)}`))

    const error = await queryTelemetry(instantInput()).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
    expect(exposedError(error)).not.toContain(query)
    expect(exposedError(error)).not.toContain(canary)
  })

  it.each(['text/plain', 'application/problem+json', 'application/json-without-utf8'])(
    'rejects and cancels a response with Content-Type %s',
    async (contentType) => {
      cachePairing()
      let cancelled = false
      const target = new Response(new ReadableStream<Uint8Array>({ cancel() { cancelled = true } }), {
        headers: { 'Content-Type': contentType },
      })
      stubFetch(target)

      const error = await queryTelemetry(instantInput()).catch((reason: unknown) => reason)

      expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
      expect(cancelled).toBe(true)
    },
  )

  it('rejects an over-limit Content-Length', async () => {
    cachePairing()
    const target = response(instantResponse())
    target.headers.set('Content-Length', String(1024 * 1024 + 1))
    stubFetch(target)

    await expect(queryTelemetry(instantInput())).rejects.toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
  })

  it('cancels an actual chunked response when it exceeds 1 MiB', async () => {
    cachePairing()
    let cancelled = false
    let pulls = 0
    const target = new Response(new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1
        if (pulls === 1) controller.enqueue(new Uint8Array(512 * 1024))
        else if (pulls === 2) {
          controller.enqueue(new Uint8Array(512 * 1024 + 1))
          return new Promise<void>(() => {})
        }
        return undefined
      },
      cancel() { cancelled = true },
    }), { headers: { 'Content-Type': 'application/json' } })
    stubFetch(target)

    const error = await queryTelemetry(instantInput()).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'CLUSTER_INVALID_RESPONSE' })
    await vi.waitFor(() => { expect(cancelled).toBe(true) })
  })

  it('passes through only safe nested unavailable errors and never reflects raw bodies or queries', async () => {
    cachePairing()
    stubFetch(response({
      jobId,
      status: 'failed',
      error: { code: 'TELEMETRY_UNAVAILABLE', message: `${query} ${canary}`, retryable: true },
    }, 503))

    const error = await queryTelemetry(instantInput()).catch((reason: unknown) => reason)

    expect(error).toMatchObject({
      code: 'TELEMETRY_UNAVAILABLE',
      message: 'The local cluster helper could not complete the request.',
      retryable: true,
    })
    expect(exposedError(error)).not.toContain(query)
    expect(exposedError(error)).not.toContain(canary)
  })

  it('times out query streaming after eight seconds and providers after ten seconds', async () => {
    cachePairing()
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})))

    const queryPending = queryTelemetry(instantInput()).catch((reason: unknown) => reason)
    await vi.advanceTimersByTimeAsync(8_000)
    await expect(queryPending).resolves.toMatchObject({ code: 'CLUSTER_TIMEOUT', retryable: true })

    const providersPending = listTelemetryProviders().catch((reason: unknown) => reason)
    await vi.advanceTimersByTimeAsync(10_000)
    await expect(providersPending).resolves.toMatchObject({ code: 'CLUSTER_TIMEOUT', retryable: true })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('cancels a query on parent abort and uses the existing best-effort disconnect operation', async () => {
    const controller = new AbortController()
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/__k8scnvs/cluster-session') return response(pairingResponse())
      if (url.endsWith('/v1/telemetry/query')) {
        controller.abort()
        throw new DOMException(`Aborted ${query} ${sessionToken}`, 'AbortError')
      }
      if (url.endsWith('/v1/cluster/disconnect')) return response({ status: 'disconnected' })
      throw new Error('Unexpected request')
    })
    vi.stubGlobal('fetch', fetchMock)

    const error = await queryTelemetry(instantInput(), controller.signal).catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(DOMException)
    expect(error).toMatchObject({ name: 'AbortError' })
    expect(exposedError(error)).not.toContain(query)
    expect(exposedError(error)).not.toContain(sessionToken)
    expect(fetchMock.mock.calls.filter((call) => String(call[0]).endsWith('/v1/telemetry/query'))).toHaveLength(1)
    expect(fetchMock.mock.calls[2]?.[0]).toBe(`${clusterUrl}/v1/cluster/disconnect`)
    expect(requestBody(fetchMock, 2)).toEqual({ version: 1, operation: 'cluster.disconnect' })
  })

  it('does not disconnect provider discovery on parent abort', async () => {
    cachePairing()
    const controller = new AbortController()
    const fetchMock = vi.fn(async () => {
      controller.abort()
      throw new DOMException('Aborted', 'AbortError')
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(listTelemetryProviders(controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('clears auth pairing and re-pairs only on the next explicit telemetry request', async () => {
    cachePairing()
    const replacementToken = 'fedcba9876543210fedcba9876543210'
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({
        jobId,
        status: 'failed',
        error: { code: 'SESSION_EXPIRED', message: canary, retryable: false },
      }, 403))
      .mockResolvedValueOnce(response(pairingResponse(replacementToken)))
      .mockResolvedValueOnce(response(instantResponse()))
    vi.stubGlobal('fetch', fetchMock)

    const error = await queryTelemetry(instantInput()).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ code: 'SESSION_EXPIRED' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(window.sessionStorage.getItem(storageKey)).toBeNull()

    await queryTelemetry(instantInput())

    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(fetchMock.mock.calls[1]?.[0]).toBe('/__k8scnvs/cluster-session')
    expect(fetchMock.mock.calls[2]?.[1]).toMatchObject({
      headers: { 'X-K8scnvs-Session': replacementToken },
    })
  })
})
