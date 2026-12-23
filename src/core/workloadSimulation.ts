// SPDX-License-Identifier: AGPL-3.0-only
import { buildResourceGraph } from './graph'
import { displayName } from './model'
import { redactResource } from './redaction'
import type { AnalysisResult, ResourceGraph, ResourceNode } from './model'
import type { SimulationResult, SimulationStep } from './simulationTypes'

function simulatedNode(node: ResourceNode): ResourceNode {
  return {
    ...node,
    provenance: 'simulated',
    raw: node.raw ? redactResource(node.raw) : undefined,
    members: node.members?.filter((member) => member.provenance !== 'observed').map(simulatedNode),
  }
}

export function toSimulationGraph(graph: ResourceGraph): ResourceGraph {
  const cloned = structuredClone(graph)
  const removed = new Set(cloned.nodes.filter((node) => node.provenance === 'observed').map((node) => node.id))
  return {
    nodes: cloned.nodes.filter((node) => !removed.has(node.id)).map(simulatedNode),
    edges: cloned.edges.filter((edge) => edge.type !== 'observed' && !removed.has(edge.source) && !removed.has(edge.target)),
    diagnostics: cloned.diagnostics,
  }
}

export function podsInGraph(graph: ResourceGraph, resourceId?: string): ResourceNode[] {
  return graph.nodes.flatMap((node) => {
    if (node.kind === 'Pod') return !resourceId || node.resourceId === resourceId ? [node] : []
    if (node.kind === 'PodGroup') return (node.members ?? []).filter((member) => !resourceId || member.resourceId === resourceId)
    return []
  })
}

function podsFor(graph: ResourceGraph, resourceId: string): ResourceNode[] {
  return podsInGraph(graph, resourceId)
}

function containerCount(pods: ResourceNode[]): number {
  return pods.reduce((sum, pod) => sum + pod.containers.length, 0)
}

function selectorEdgeCount(graph: ResourceGraph, pods: ResourceNode[]): number {
  const podIds = new Set(pods.map((pod) => pod.id))
  const groupIds = new Set(graph.nodes.filter((node) => node.kind === 'PodGroup' &&
    (node.members ?? []).some((member) => podIds.has(member.id))).map((node) => node.id))
  return graph.edges.filter((edge) => edge.type === 'selector' &&
    (podIds.has(edge.target) || groupIds.has(edge.target))).length
}

function deltaText(value: number, singular: string, plural = `${singular}s`): string {
  const amount = Math.abs(value)
  const noun = amount === 1 ? singular : plural
  return `${value >= 0 ? 'adds' : 'removes'} ${amount} ${noun}`
}

export function simulateScaling(analysis: AnalysisResult, resourceId: string, replicas: number): SimulationResult {
  if (!Number.isInteger(replicas) || replicas < 0 || replicas > 100) {
    throw new Error('Simulated replicas must be a nonnegative integer no greater than 100.')
  }
  const target = analysis.resources.find((resource) => resource.id === resourceId)
  if (!target) throw new Error(`not found in this project: workload "${resourceId}"`)
  if (!['Deployment', 'ReplicaSet', 'StatefulSet'].includes(target.kind)) {
    throw new Error(`Simulated scaling is not applicable to ${target.kind} "${displayName(target)}".`)
  }
  const beforePods = podsFor(analysis.graph, target.id)
  const beforeContainers = containerCount(beforePods)
  const beforeSelectorEdges = selectorEdgeCount(analysis.graph, beforePods)
  const updatedResources = analysis.resources.map((resource) => resource.id === target.id
    ? {
        ...resource,
        spec: { ...resource.spec, replicas },
        raw: { ...resource.raw, spec: { ...resource.spec, replicas } },
      }
    : resource)
  const graph = toSimulationGraph(buildResourceGraph(updatedResources))
  const afterPods = podsFor(graph, target.id)
  const afterContainers = containerCount(afterPods)
  const afterSelectorEdges = selectorEdgeCount(graph, afterPods)
  const podDelta = afterPods.length - beforePods.length
  const containerDelta = afterContainers - beforeContainers
  const summary = `Simulated scaling ${target.kind} "${displayName(target)}" from ${beforePods.length} to ${replicas}: ${deltaText(podDelta, 'expected Pod')} and ${deltaText(containerDelta, 'container instance')}.`
  const steps: SimulationStep[] = [
    {
      id: 'desired-replicas', title: 'Desired replicas', status: 'expected',
      explanation: `${target.kind} "${displayName(target)}" now declares ${replicas} replicas in the simulation; its expected controller desired count is ${replicas}.`,
      evidence: [`spec.replicas: ${beforePods.length} → ${replicas}`],
    },
    {
      id: 'expected-pods', title: 'Expected Pods', status: 'expected',
      explanation: `The real expansion engine ${deltaText(podDelta, 'expected Pod')} and ${deltaText(containerDelta, 'container instance')}.`,
      evidence: [`Expected Pods: ${beforePods.length} → ${afterPods.length}`, `Container instances: ${beforeContainers} → ${afterContainers}`],
    },
    {
      id: 'service-selection', title: 'Service selection', status: 'expected',
      explanation: `Selector relationships are recomputed from the simulated Pod templates. This change ${deltaText(afterSelectorEdges - beforeSelectorEdges, 'selector relationship', 'selector relationships')}.`,
      evidence: [`Service selector edges: ${beforeSelectorEdges} → ${afterSelectorEdges}`],
    },
    {
      id: 'runtime-unknown', title: 'Runtime state', status: 'unknown',
      explanation: 'Actual creation, deletion, readiness, rollout health, and traffic remain unknown without a cluster.',
      evidence: ['No observed controller action is asserted.'],
    },
  ]
  return { scenario: 'scaling', label: 'Simulated', summary, graph, steps, sourceResourceId: resourceId }
}

export function simulatePodFailure(analysis: AnalysisResult, resourceId: string): SimulationResult {
  const group = analysis.graph.nodes.find((node) => node.kind === 'PodGroup' && node.members?.some((member) => member.id === resourceId))
  const failed = group?.members?.find((member) => member.id === resourceId) ??
    analysis.graph.nodes.find((node) => node.id === resourceId && node.kind === 'Pod')
  if (!failed) throw new Error(`not found in this project: Pod "${resourceId}"`)
  if (failed.provenance === 'observed') throw new Error('Simulated Pod failure requires a declared or expected Pod, not observed state.')

  const graph = toSimulationGraph(analysis.graph)
  const relationshipId = group?.id ?? resourceId
  const affectedEdges = graph.edges.filter((edge) => edge.source === relationshipId || edge.target === relationshipId)
  const controllerBacked = Boolean(failed.resourceId)
  const replacement: ResourceNode | null = controllerBacked ? {
    ...failed,
    id: `${resourceId}/simulated-replacement`,
    name: `${failed.name} · simulated replacement`,
    provenance: 'simulated',
    raw: failed.raw ? redactResource(failed.raw) : undefined,
  } : null
  if (replacement?.raw) delete replacement.raw.status

  graph.nodes = graph.nodes.flatMap((node) => {
    if (group && node.id === group.id) {
      const members = (node.members ?? []).flatMap((member) => {
        if (member.id !== resourceId) return [member]
        return replacement ? [replacement] : []
      })
      return [{ ...node, members, memberCount: members.length }]
    }
    if (!group && node.id === resourceId) return []
    return [{ ...node, members: node.members?.filter((member) => member.id !== resourceId) }]
  })
  if (replacement && !group) graph.nodes.push(replacement)
  graph.edges = graph.edges.filter((edge) => edge.source !== relationshipId && edge.target !== relationshipId)
  if (replacement) {
    for (const edge of affectedEdges) {
      graph.edges.push({
        ...edge,
        id: `${edge.id}/simulated-replacement`,
        source: edge.source === relationshipId && !group ? replacement.id : edge.source,
        target: edge.target === relationshipId && !group ? replacement.id : edge.target,
        explanation: `Simulated expected relationship for replacement Pod "${replacement.name}". Actual endpoint membership is unknown.`,
      })
    }
  }
  const selectorCount = affectedEdges.filter((edge) => edge.type === 'selector').length
  const steps: SimulationStep[] = [
    {
      id: 'readiness', title: 'Readiness assumption', status: 'unknown',
      explanation: `The scenario assumes Pod "${failed.name}" becomes unavailable. It does not observe a phase, probe result, restart, or failure event.`,
      evidence: ['Simulated assumption only.'],
    },
    {
      id: 'endpoints', title: 'Service endpoints', status: 'unknown',
      explanation: `${selectorCount} selector relationship${selectorCount === 1 ? '' : 's'} would need endpoint re-evaluation. Actual ready EndpointSlice membership and traffic are unknown.`,
      evidence: [`Affected selector relationships: ${selectorCount}`],
    },
    {
      id: 'replacement', title: 'Expected replacement', status: replacement ? 'expected' : 'unknown',
      explanation: replacement
        ? `The desired replica count is unchanged, so reconciliation is expected to create a replacement named "${replacement.name}" in this educational model.`
        : 'No controller declares a replica requirement for this standalone Pod; recreation is unknown and no replacement is modeled.',
      evidence: replacement ? [`Desired Pods before and after: ${podsFor(analysis.graph, failed.resourceId ?? '').length}`] : ['No controller-backed desired count exists.'],
    },
  ]
  return {
    scenario: 'pod-failure', label: 'Simulated',
    summary: replacement
      ? `Simulated failure of Pod "${failed.name}" with expected replacement "${replacement.name}"; actual readiness and endpoint updates remain unknown.`
      : `Simulated failure of standalone Pod "${failed.name}"; no controller-backed replacement is inferred.`,
    graph, steps, sourceResourceId: resourceId,
  }
}
