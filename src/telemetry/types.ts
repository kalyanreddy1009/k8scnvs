// SPDX-License-Identifier: AGPL-3.0-only
export type TelemetryProviderId = 'prometheus' | 'opentelemetry'

export interface TelemetryProvider {
  id: TelemetryProviderId
  destination: string
}

export interface TelemetryQueryInput {
  jobId?: string
  provider: TelemetryProviderId
  query: string
  rangeSeconds: number
  stepSeconds: number
}

export interface TelemetryPoint {
  timestamp: string
  value: string
}

export interface TelemetrySeries {
  metric: string
  labels: Record<string, string>
  values: TelemetryPoint[]
}

export interface TelemetryWarning {
  code: string
  message: string
}

export interface TelemetryProvenance {
  queriedAt: string
  start: string
  end: string
  stepSeconds: number
}

export interface TelemetryQueryResult {
  jobId: string
  status: 'complete' | 'partial'
  provider: TelemetryProviderId
  resultType: 'vector' | 'matrix'
  series: TelemetrySeries[]
  warnings: TelemetryWarning[]
  provenance: TelemetryProvenance
}
