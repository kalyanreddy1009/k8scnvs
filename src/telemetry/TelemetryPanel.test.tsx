// SPDX-License-Identifier: AGPL-3.0-only
import '@testing-library/jest-dom/vitest'
import { useState } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ResourceGraph, ResourceNode } from '../core'
import { listTelemetryProviders, queryTelemetry } from './client'
import { TelemetryPanel } from './TelemetryPanel'
import { projectTelemetryTraffic } from './traffic'
import type { TelemetryQueryResult } from './types'

vi.mock('./client', () => ({
  listTelemetryProviders: vi.fn(),
  queryTelemetry: vi.fn(),
}))

const providers = [
  { id: 'prometheus' as const, destination: 'http://127.0.0.1:9090' },
  { id: 'opentelemetry' as const, destination: 'http://127.0.0.1:4318' },
]
const timestamp = '2026-12-06T12:00:00.000Z'

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((resolvePromise) => { resolve = resolvePromise })
  return { promise, resolve }
}

function service(name: string): ResourceNode {
  return {
    id: `core/Service/shop/${name}`,
    kind: 'Service',
    name,
    namespace: 'shop',
    scope: 'namespaced',
    category: 'network',
    provenance: 'observed',
    labels: {},
    containers: [],
    synthetic: false,
  }
}

const observedGraph: ResourceGraph = {
  nodes: [service('frontend'), service('api')],
  edges: [],
  diagnostics: [],
}

function queryResult(overrides: Partial<TelemetryQueryResult> = {}): TelemetryQueryResult {
  return {
    jobId: 'query-job',
    status: 'complete',
    provider: 'opentelemetry',
    resultType: 'matrix',
    series: [{
      metric: 'http_requests_total',
      labels: { source: 'frontend', destination: 'api', namespace: 'shop', code: '200' },
      values: [
        { timestamp: '2026-12-06T11:59:45.000Z', value: '1.25' },
        { timestamp, value: '2.50' },
      ],
    }],
    warnings: [],
    provenance: {
      queriedAt: timestamp,
      start: '2026-12-06T11:59:00.000Z',
      end: timestamp,
      stepSeconds: 15,
    },
    ...overrides,
  }
}

function Harness() {
  const [result, setResult] = useState<TelemetryQueryResult | null>(null)
  return <TelemetryPanel result={result} traffic={projectTelemetryTraffic(result, observedGraph)} onResultChange={setResult} />
}

beforeEach(() => {
  vi.mocked(listTelemetryProviders).mockResolvedValue(providers)
  vi.mocked(queryTelemetry).mockResolvedValue(queryResult())
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('TelemetryPanel', () => {
  it('loads startup-approved providers, queries only explicitly, and renders actual result provenance and points', async () => {
    render(<Harness />)
    expect(await screen.findByText(providers[0]!.destination)).toBeVisible()
    expect(queryTelemetry).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText('Telemetry provider'), { target: { value: 'opentelemetry' } })
    expect(screen.getByText(providers[1]!.destination)).toBeVisible()
    fireEvent.change(screen.getByLabelText('Recording window'), { target: { value: '60' } })
    expect(screen.getByLabelText('Step (seconds)')).toHaveValue(15)
    fireEvent.change(screen.getByLabelText('PromQL query'), { target: { value: 'http_requests_total' } })
    expect(queryTelemetry).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Run telemetry query' }))

    await waitFor(() => expect(queryTelemetry).toHaveBeenCalledWith({
      provider: 'opentelemetry',
      query: 'http_requests_total',
      rangeSeconds: 60,
      stepSeconds: 15,
    }, expect.any(AbortSignal)))
    const resultTable = await screen.findByRole('table')
    expect(within(resultTable).getByText('http_requests_total')).toBeVisible()
    expect(screen.getByText('source=frontend')).toBeVisible()
    expect(screen.getByText('2.50')).toBeVisible()
    expect(screen.getAllByText(timestamp).length).toBeGreaterThan(1)
    expect(screen.getByText('1 measured traffic overlay from actual matched series. Values are not combined.')).toBeVisible()

    fireEvent.change(screen.getByLabelText('PromQL query'), { target: { value: 'up' } })
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.getByText(/No telemetry result\. Run an explicit query/)).toBeVisible()
  })

  it('displays unnamed function results in the table and unresolved traffic without inventing a name', () => {
    const unnamed = queryResult({
      series: [{
        metric: '',
        labels: { source: 'frontend', destination: 'api', namespace: 'shop' },
        values: [{ timestamp, value: '2.50' }],
      }],
    })
    const view = render(<TelemetryPanel
      result={unnamed}
      traffic={projectTelemetryTraffic(unnamed, observedGraph)}
      onResultChange={vi.fn()}
    />)

    expect(screen.getByText('Unnamed function result', { exact: true })).toBeVisible()
    expect(screen.getByText('1 measured traffic overlay from actual matched series. Values are not combined.')).toBeVisible()
    expect(unnamed.series[0]?.metric).toBe('')
    view.unmount()

    const unresolved = queryResult({
      series: [{
        metric: '',
        labels: { source: 'frontend', destination: 'api', namespace: 'missing' },
        values: [{ timestamp, value: '2.50' }],
      }],
    })
    render(<TelemetryPanel
      result={unresolved}
      traffic={projectTelemetryTraffic(unresolved, observedGraph)}
      onResultChange={vi.fn()}
    />)
    expect(screen.getByText(/Series 1 \(Unnamed function result\): .*not found among observed core Services/)).toBeVisible()
  })

  it('aborts and ignores requests invalidated by input changes or unmount', async () => {
    const first = deferred<TelemetryQueryResult>()
    const second = deferred<TelemetryQueryResult>()
    vi.mocked(queryTelemetry).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const view = render(<Harness />)
    expect(await screen.findByText(providers[0]!.destination)).toBeVisible()
    const input = screen.getByLabelText('PromQL query')
    fireEvent.change(input, { target: { value: 'first_query' } })
    fireEvent.click(screen.getByRole('button', { name: 'Run telemetry query' }))
    await waitFor(() => expect(queryTelemetry).toHaveBeenCalledTimes(1))
    const firstSignal = vi.mocked(queryTelemetry).mock.calls[0]?.[1]

    fireEvent.change(input, { target: { value: 'second_query' } })
    expect(firstSignal?.aborted).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Run telemetry query' }))
    await waitFor(() => expect(queryTelemetry).toHaveBeenCalledTimes(2))
    const secondSignal = vi.mocked(queryTelemetry).mock.calls[1]?.[1]
    view.unmount()
    expect(secondSignal?.aborted).toBe(true)

    await act(async () => {
      first.resolve(queryResult({ provider: 'prometheus' }))
      second.resolve(queryResult({ provider: 'prometheus' }))
      await Promise.all([first.promise, second.promise])
    })
  })

  it('makes partial, warning, and empty states explicit without claiming healthy zero traffic', async () => {
    render(<TelemetryPanel
      result={queryResult({ status: 'partial', series: [], warnings: [{ code: 'PARTIAL', message: 'One target did not respond.' }] })}
      traffic={{ edges: [], unresolved: [] }}
      onResultChange={vi.fn()}
    />)
    expect(await screen.findByText(/Partial telemetry result:/)).toBeVisible()
    expect(screen.getByText(/One target did not respond\./)).toBeVisible()
    expect(screen.getByText('No series returned; observed traffic unavailable. This is not a claim of healthy zero traffic.')).toBeVisible()
  })

  it('reports unavailable provider discovery and configuration', async () => {
    vi.mocked(listTelemetryProviders).mockResolvedValueOnce([])
    const { unmount } = render(<Harness />)
    expect(await screen.findByText('No telemetry providers are configured. Observed traffic is unavailable.')).toBeVisible()
    unmount()

    vi.mocked(listTelemetryProviders).mockRejectedValueOnce(new Error('Provider discovery failed safely.'))
    render(<Harness />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Telemetry providers unavailable: Provider discovery failed safely.')
  })
})
