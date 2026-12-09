// SPDX-License-Identifier: AGPL-3.0-only
import type { ResourceGraph } from './model'

export type SimulationScenario = 'scaling' | 'pod-failure' | 'scheduling' | 'networking' | 'storage' | 'configuration-errors'

export type SimulationInput =
  | { scenario: 'scaling'; resourceId: string; replicas: number }
  | { scenario: 'pod-failure'; resourceId: string }
  | { scenario: 'scheduling'; resourceId?: string }
  | { scenario: 'networking'; resourceId?: string }
  | { scenario: 'storage'; resourceId?: string }
  | { scenario: 'configuration-errors' }

export interface SimulationStep {
  id: string
  title: string
  explanation: string
  status: 'expected' | 'blocked' | 'unknown'
  evidence: string[]
}

export interface SimulationResult {
  scenario: SimulationScenario
  label: 'Simulated'
  summary: string
  graph: ResourceGraph
  steps: SimulationStep[]
  sourceResourceId?: string
}
