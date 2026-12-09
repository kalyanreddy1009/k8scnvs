// SPDX-License-Identifier: AGPL-3.0-only
import type { ResourceGraph } from '../core'
import type { TelemetryProviderId, TelemetryQueryResult, TelemetrySeries } from './types'

export interface TelemetryTrafficEdge {
  id: string
  source: string
  target: string
  provider: TelemetryProviderId
  metric: string
  timestamp: string
  value: string
}

export interface UnresolvedTelemetryTraffic {
  seriesIndex: number
  metric: string
  reason: string
}

export interface TelemetryTrafficProjection {
  edges: TelemetryTrafficEdge[]
  unresolved: UnresolvedTelemetryTraffic[]
}

export function telemetryMetricLabel(metric: string): string {
  return metric === '' ? 'Unnamed function result' : metric
}

function serviceId(graph: ResourceGraph, namespace: string, name: string): string | null {
  const id = `core/Service/${namespace}/${name}`
  return graph.nodes.some((node) => node.id === id && node.kind === 'Service' &&
    node.name === name && node.namespace === namespace && node.provenance === 'observed' && !node.synthetic)
    ? id
    : null
}

function unresolved(seriesValue: TelemetrySeries, seriesIndex: number, detail: string): UnresolvedTelemetryTraffic {
  return {
    seriesIndex,
    metric: seriesValue.metric,
    reason: `Series ${seriesIndex + 1} (${telemetryMetricLabel(seriesValue.metric)}): ${detail}. Observed traffic is unresolved.`,
  }
}

export function projectTelemetryTraffic(
  result: TelemetryQueryResult | null,
  graph: ResourceGraph | null,
): TelemetryTrafficProjection {
  const projection: TelemetryTrafficProjection = { edges: [], unresolved: [] }
  if (!result) return projection

  result.series.forEach((seriesValue, seriesIndex) => {
    const missing = ['source', 'destination', 'namespace'].filter((label) => !seriesValue.labels[label])
    if (missing.length > 0) {
      projection.unresolved.push(unresolved(seriesValue, seriesIndex,
        `required labels must be nonempty; missing or empty: ${missing.join(', ')}`))
      return
    }
    if (!graph) {
      projection.unresolved.push(unresolved(seriesValue, seriesIndex, 'observed graph unavailable'))
      return
    }
    const point = seriesValue.values.at(-1)
    if (!point) {
      projection.unresolved.push(unresolved(seriesValue, seriesIndex, 'no actual points'))
      return
    }
    const numericValue = Number(point.value)
    if (!Number.isFinite(numericValue) || numericValue <= 0) {
      projection.unresolved.push(unresolved(seriesValue, seriesIndex,
        `last actual point ${point.value} is not a finite positive value`))
      return
    }

    const namespace = seriesValue.labels.namespace!
    const sourceName = seriesValue.labels.source!
    const destinationName = seriesValue.labels.destination!
    const source = serviceId(graph, namespace, sourceName)
    const target = serviceId(graph, namespace, destinationName)
    if (!source || !target) {
      const missingServices = [
        ...(!source ? [`source Service ${namespace}/${sourceName} was not found among observed core Services`] : []),
        ...(!target ? [`destination Service ${namespace}/${destinationName} was not found among observed core Services`] : []),
      ]
      projection.unresolved.push(unresolved(seriesValue, seriesIndex, missingServices.join('; ')))
      return
    }

    projection.edges.push({
      id: `telemetry:${result.jobId}:${seriesIndex}`,
      source,
      target,
      provider: result.provider,
      metric: telemetryMetricLabel(seriesValue.metric),
      timestamp: point.timestamp,
      value: point.value,
    })
  })

  return projection
}
