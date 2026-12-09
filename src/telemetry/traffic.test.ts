// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import type { ResourceGraph, ResourceNode } from '../core'
import type { TelemetryQueryResult, TelemetrySeries } from './types'
import { projectTelemetryTraffic } from './traffic'

const firstTimestamp = '2026-12-06T11:59:45.000Z'
const lastTimestamp = '2026-12-06T12:00:00.000Z'

function service(name: string, namespace = 'shop', overrides: Partial<ResourceNode> = {}): ResourceNode {
  return {
    id: `core/Service/${namespace}/${name}`,
    kind: 'Service',
    name,
    namespace,
    scope: 'namespaced',
    category: 'network',
    provenance: 'observed',
    labels: {},
    containers: [],
    synthetic: false,
    ...overrides,
  }
}

function graph(...nodes: ResourceNode[]): ResourceGraph {
  return { nodes, edges: [], diagnostics: [] }
}

function series(overrides: Partial<TelemetrySeries> = {}): TelemetrySeries {
  return {
    metric: 'http_requests_total',
    labels: { source: 'frontend', destination: 'api', namespace: 'shop', code: '200' },
    values: [
      { timestamp: firstTimestamp, value: '99.75' },
      { timestamp: lastTimestamp, value: '2.50' },
    ],
    ...overrides,
  }
}

function result(seriesValues: TelemetrySeries[] = [series()]): TelemetryQueryResult {
  return {
    jobId: 'telemetry-job',
    status: 'complete',
    provider: 'prometheus',
    resultType: 'matrix',
    series: seriesValues,
    warnings: [],
    provenance: {
      queriedAt: lastTimestamp,
      start: '2026-12-06T11:59:00.000Z',
      end: lastTimestamp,
      stepSeconds: 15,
    },
  }
}

const observedServices = () => graph(service('frontend'), service('api'), service('api', 'other'))

describe('telemetry traffic projection', () => {
  it('matches only observed core Services in the series namespace and preserves direction and provenance', () => {
    const input = result()
    const projection = projectTelemetryTraffic(input, observedServices())

    expect(projection.unresolved).toEqual([])
    expect(projection.edges).toEqual([{
      id: 'telemetry:telemetry-job:0',
      source: 'core/Service/shop/frontend',
      target: 'core/Service/shop/api',
      provider: 'prometheus',
      metric: 'http_requests_total',
      timestamp: lastTimestamp,
      value: '2.50',
    }])
    expect(projection.edges[0]?.value).not.toBe('102.25')
  })

  it('allows an unnamed function result to create measured traffic with an explicit display label', () => {
    const input = result([series({ metric: '' })])

    const projection = projectTelemetryTraffic(input, observedServices())

    expect(projection.unresolved).toEqual([])
    expect(projection.edges).toHaveLength(1)
    expect(projection.edges[0]).toMatchObject({
      source: 'core/Service/shop/frontend',
      target: 'core/Service/shop/api',
      metric: 'Unnamed function result',
      value: '2.50',
    })
    expect(input.series[0]?.metric).toBe('')
  })

  it('labels unresolved unnamed series without replacing their empty metric identity', () => {
    const projection = projectTelemetryTraffic(result([series({ metric: '', values: [] })]), observedServices())

    expect(projection.edges).toEqual([])
    expect(projection.unresolved[0]?.metric).toBe('')
    expect(projection.unresolved[0]?.reason).toContain('(Unnamed function result): no actual points')
  })

  it.each(['0', '-0', '-1', 'NaN', 'Inf', '+Inf', '-Inf'])('rejects a non-positive or non-finite last actual point: %s', (value) => {
    const projection = projectTelemetryTraffic(result([
      series({ values: [{ timestamp: firstTimestamp, value: '8' }, { timestamp: lastTimestamp, value }] }),
    ]), observedServices())

    expect(projection.edges).toEqual([])
    expect(projection.unresolved).toHaveLength(1)
    expect(projection.unresolved[0]?.reason).toMatch(/finite positive/i)
    expect(projection.unresolved[0]?.reason).toContain(value)
  })

  it.each(['source', 'destination', 'namespace'])('reports a missing or empty %s label', (label) => {
    for (const value of [undefined, '']) {
      const labels: Record<string, string> = { source: 'frontend', destination: 'api', namespace: 'shop' }
      if (value === undefined) delete labels[label]
      else labels[label] = value
      const projection = projectTelemetryTraffic(result([series({ labels })]), observedServices())

      expect(projection.edges).toEqual([])
      expect(projection.unresolved[0]?.reason).toContain(label)
      expect(projection.unresolved[0]?.reason).toMatch(/missing|nonempty/i)
    }
  })

  it('reports unmatched source and destination Services without fabricating nodes', () => {
    const observed = observedServices()
    const before = JSON.stringify(observed)
    const projection = projectTelemetryTraffic(result([
      series({ labels: { source: 'missing', destination: 'api', namespace: 'shop' } }),
      series({ labels: { source: 'frontend', destination: 'api', namespace: 'absent' } }),
    ]), observed)

    expect(projection.edges).toEqual([])
    expect(projection.unresolved.map((item) => item.reason)).toEqual([
      expect.stringMatching(/source.*missing.*not found/i),
      expect.stringMatching(/source.*frontend|destination.*api/i),
    ])
    expect(JSON.stringify(observed)).toBe(before)
    expect(observed.nodes).toHaveLength(3)
  })

  it('does not match non-core, non-observed, or synthetic Service-shaped nodes', () => {
    const observed = graph(
      service('frontend', 'shop', { id: 'apps/Service/shop/frontend' }),
      service('api', 'shop', { provenance: 'declared' }),
    )
    const projection = projectTelemetryTraffic(result(), observed)

    expect(projection.edges).toEqual([])
    expect(projection.unresolved[0]?.reason).toMatch(/source.*not found/i)
    expect(projectTelemetryTraffic(result(), graph(service('frontend'), service('api', 'shop', { synthetic: true }))).edges).toEqual([])
  })

  it('reports a series with no actual points', () => {
    const projection = projectTelemetryTraffic(result([series({ values: [] })]), observedServices())
    expect(projection.edges).toEqual([])
    expect(projection.unresolved[0]?.reason).toMatch(/no actual points/i)
  })

  it('returns an explicitly empty projection when there is no result', () => {
    expect(projectTelemetryTraffic(null, observedServices())).toEqual({ edges: [], unresolved: [] })
  })

  it('reports unavailable observed topology when a result has no graph', () => {
    const projection = projectTelemetryTraffic(result(), null)
    expect(projection.edges).toEqual([])
    expect(projection.unresolved[0]?.reason).toMatch(/observed graph unavailable/i)
  })

  it('keeps duplicate actual series separate with stable identities and unsummed values', () => {
    const duplicate = series()
    const projection = projectTelemetryTraffic(result([duplicate, duplicate]), observedServices())

    expect(projection.edges).toHaveLength(2)
    expect(projection.edges.map((edge) => edge.id)).toEqual([
      'telemetry:telemetry-job:0',
      'telemetry:telemetry-job:1',
    ])
    expect(projection.edges.map((edge) => edge.value)).toEqual(['2.50', '2.50'])
    expect(projection.edges[0]?.timestamp).toBe(lastTimestamp)
    expect(projection.edges[1]?.metric).toBe('http_requests_total')
  })
})
