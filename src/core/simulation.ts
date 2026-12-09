// SPDX-License-Identifier: AGPL-3.0-only
import type { AnalysisResult } from './model'
import type { SimulationInput, SimulationResult } from './simulationTypes'

export function isCurrentAnalysis(analysis: AnalysisResult | null | undefined): analysis is AnalysisResult {
  return Boolean(analysis?.valid &&
    !analysis.resources.some((resource) => resource.stale) &&
    !analysis.graph.nodes.some((node) => node.stale) &&
    !analysis.graph.edges.some((edge) => edge.stale))
}
import { simulateScaling, simulatePodFailure } from './workloadSimulation'
import { simulateScheduling } from './schedulingSimulation'
import { simulateNetworking } from './networkSimulation'
import { simulateStorage } from './storageSimulation'
import { simulateConfigurationErrors } from './configurationErrors'

export function simulateScenario(analysis: AnalysisResult, input: SimulationInput): SimulationResult {
  switch (input.scenario) {
    case 'scaling': return simulateScaling(analysis, input.resourceId, input.replicas)
    case 'pod-failure': return simulatePodFailure(analysis, input.resourceId)
    case 'scheduling': return simulateScheduling(analysis, input.resourceId)
    case 'networking': return simulateNetworking(analysis, input.resourceId)
    case 'storage': return simulateStorage(analysis, input.resourceId)
    case 'configuration-errors': return simulateConfigurationErrors(analysis)
  }
}
