import type { AnalysisResult } from './model'
import type { SimulationInput, SimulationResult } from './simulationTypes'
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
