// SPDX-License-Identifier: AGPL-3.0-only
export type {
  AnalysisResult,
  ContainerPortSummary,
  ContainerSummary,
  Diagnostic,
  DocumentAnalysis,
  LabelSelector,
  LabelSelectorRequirement,
  ManifestSource,
  NormalizedResource,
  ObservedMetadata,
  Provenance,
  RelationshipType,
  ResourceCategory,
  ResourceGraph,
  ResourceNode,
  ResourceRelationship,
  ResourceScope,
  SourceLocation,
} from './model'
export { analyzeManifest, analyzeManifestSet } from './analysis'
export { buildResourceGraph } from './graph'
export { parseManifest } from './parser'
export { redactResource, redactedAnnotations } from './redaction'
export { matchesLabelSelector, matchesLabels } from './relationships'
export { getKindModule, kindRegistry } from './registry'
export type { ResourceExpansion, ResourceKindModule, ResourceReference, ReferenceTarget } from './kinds/shared'
export { summarizeConfigurationChange } from './changeSummary'
export type { ConfigurationChangeSummary } from './changeSummary'
export { simulateScenario, isCurrentAnalysis } from './simulation'
export { toSimulationGraph, podsInGraph } from './workloadSimulation'
export type { SimulationInput, SimulationResult, SimulationScenario, SimulationStep } from './simulationTypes'
export { connectedPath } from './connectedPath'
export type { ConnectedPath } from './connectedPath'
export { simulationFocus } from './simulationFocus'
