// SPDX-License-Identifier: AGPL-3.0-only
import type { DriftStatus } from '../observed/drift'
import type { TelemetryProviderId } from '../telemetry/types'

export type AIProvider = 'openai' | 'ollama'
export type AIProcessing = 'remote' | 'local'

export interface AIUnavailableStatus {
  configured: false
  verification: 'unavailable'
}

export interface AIConfiguredStatus {
  configured: true
  provider: AIProvider
  model: string
  destination: string
  processing: AIProcessing
  verification: 'not-verified'
}

export type AIStatus = AIUnavailableStatus | AIConfiguredStatus

export interface AIResourceMetadata {
  name: string
  namespace: string
  labels?: Record<string, string>
}

export interface AIResourcePayload {
  apiVersion: string
  kind: string
  metadata: AIResourceMetadata
  spec?: Record<string, unknown>
  data?: Record<string, string>
}

export interface AIObservation {
  uid: string
  resourceVersion: string
  generation: number
  observedAt: string
}

export interface AIDrift {
  status: DriftStatus
  changedPaths: string[]
  unknownPaths: string[]
}

export interface AIResourceContext {
  id: string
  apiVersion: string
  kind: string
  name: string
  namespace: string
  labels?: Record<string, string>
  desired?: AIResourcePayload
  observed?: AIResourcePayload
  observation?: AIObservation
  drift?: AIDrift
}

export interface AITelemetryPoint {
  timestamp: string
  value: string
}

export interface AITelemetryContext {
  provider: TelemetryProviderId
  metric: string
  labels: Record<string, string>
  points: AITelemetryPoint[]
}

export interface AIContext {
  resources: AIResourceContext[]
  telemetry?: AITelemetryContext[]
}

export interface AICompletionInput {
  jobId?: string
  question: string
  consent: boolean
  context: AIContext
}

export interface AICompletion {
  jobId: string
  status: 'complete'
  provider: AIProvider
  model: string
  processing: AIProcessing
  answer: string
  verification: 'not-verified'
}
