// SPDX-License-Identifier: AGPL-3.0-only
import { eligibleNodes, nodeMatchesWorkload } from './kinds/scheduling'
import { displayName, isRecord } from './model'
import { toSimulationGraph } from './workloadSimulation'
import type { AnalysisResult, NormalizedResource } from './model'
import type { SimulationResult, SimulationStep } from './simulationTypes'

export function workloadPod(resource: NormalizedResource): NormalizedResource {
  if (resource.kind === 'Pod') return resource
  const job = isRecord(resource.spec.jobTemplate) && isRecord(resource.spec.jobTemplate.spec) ? resource.spec.jobTemplate.spec : undefined
  const declared = resource.spec.template ?? job?.template
  const template = isRecord(declared) ? declared : undefined
  return {
    ...resource,
    kind: 'Pod',
    spec: template && isRecord(template.spec) ? template.spec : {},
  }
}

function requestEvidence(resource: NormalizedResource): string[] {
  const containers = Array.isArray(resource.spec.containers) ? resource.spec.containers : []
  return containers.flatMap((container, index) => {
    if (!isRecord(container) || !isRecord(container.resources) || !isRecord(container.resources.requests)) return []
    const requests = container.resources.requests
    return Object.entries(requests).filter(([key, value]) =>
      (key === 'cpu' || key === 'memory') && (typeof value === 'string' || typeof value === 'number'))
      .map(([key, value]) => `${String(container.name ?? `container-${index + 1}`)} ${key} request: ${String(value)}`)
  })
}

function nodeEvidence(node: NormalizedResource): string {
  const taints = isRecord(node.raw?.spec) && Array.isArray(node.raw.spec.taints) ? node.raw.spec.taints : []
  const taintText = taints.filter(isRecord).map((taint) => `${String(taint.key ?? '')}=${String(taint.value ?? '')}:${String(taint.effect ?? '')}`)
  return `${node.name} labels ${JSON.stringify(node.labels)}${taintText.length ? `; taints ${taintText.join(', ')}` : ''}`
}

export function simulateScheduling(analysis: AnalysisResult, resourceId?: string): SimulationResult {
  const graph = toSimulationGraph(analysis.graph)
  const resource = resourceId
    ? analysis.resources.find((candidate) => candidate.id === resourceId)
    : analysis.resources.find((candidate) => candidate.kind === 'Pod') ?? analysis.resources.find((candidate) => isRecord(candidate.spec.template))
  if (!resource) {
    const steps: SimulationStep[] = [{
      id: 'missing-workload', title: 'Workload', status: 'blocked',
      explanation: `not found in this project: scheduling workload "${resourceId ?? 'default selection'}".`,
      evidence: ['Choose a declared Pod or workload with a Pod template.'],
    }]
    return { scenario: 'scheduling', label: 'Simulated', summary: 'Simulated scheduling has no workload to evaluate.', graph, steps, sourceResourceId: resourceId }
  }
  const pod = workloadPod(resource)
  const nodes = analysis.resources.filter((candidate) => candidate.kind === 'Node')
  const eligible = eligibleNodes(pod, analysis.resources)
  const eligibleIds = new Set(eligible.map((node) => node.id))
  const blocked = nodes.filter((node) => !eligibleIds.has(node.id))
  const requests = requestEvidence(pod)
  const steps: SimulationStep[] = [
    {
      id: 'candidates', title: 'Candidate Nodes', status: eligible.length > 0 ? 'expected' : nodes.length > 0 ? 'blocked' : 'unknown',
      explanation: eligible.length > 0
        ? `${eligible.length} declared Node${eligible.length === 1 ? ' is' : 's are'} eligible under the static nodeSelector, required node-affinity, and NoSchedule rules.`
        : nodes.length > 0
          ? 'There are no eligible Nodes under the declared static rules; no placement is inferred.'
          : 'This project declares no Nodes, which is usual because a cluster provides them. Eligibility cannot be evaluated.',
      evidence: eligible.map((node) => `${node.name} is eligible.`),
    },
    {
      id: 'blockers', title: 'Blocking conditions', status: blocked.length > 0 ? 'blocked' : 'expected',
      explanation: blocked.length > 0
        ? 'These declared Nodes fail a selector, required affinity, or NoSchedule-taint check.'
        : 'No declared Node is blocked by the evaluated static rules.',
      evidence: blocked.map((node) => `${nodeEvidence(node)}; static eligibility: ${nodeMatchesWorkload(pod, node)}`),
    },
    {
      id: 'requests', title: 'Resource requests', status: requests.length > 0 ? 'expected' : 'unknown',
      explanation: requests.length > 0
        ? 'Declared requests are inputs to scheduling, not current usage or proof of available capacity.'
        : 'No CPU or memory requests are declared. Missing requests are not automatically a scheduling failure.',
      evidence: requests.length > 0 ? requests : ['No declared CPU/memory requests.'],
    },
    {
      id: 'outcome', title: 'Scheduler outcome', status: 'unknown',
      explanation: 'Live free capacity, current Pod placements, preferred scoring, preemption, queueing, and the final selected Node remain unknown.',
      evidence: ['No exact scheduler decision is claimed.'],
    },
  ]
  return {
    scenario: 'scheduling', label: 'Simulated',
    summary: eligible.length > 0
      ? `Simulated scheduling for ${resource.kind} "${displayName(resource)}" finds ${eligible.length} eligible Node${eligible.length === 1 ? '' : 's'}; exact placement and live resource availability remain unknown.`
      : nodes.length === 0
        ? `Simulated scheduling for ${resource.kind} "${displayName(resource)}" cannot compare Nodes, because no Nodes are declared in this project; the cluster decides placement.`
        : `Simulated scheduling for ${resource.kind} "${displayName(resource)}" finds no eligible Nodes; live capacity and scheduler scoring remain unknown.`,
    graph, steps, sourceResourceId: resource.id,
  }
}
