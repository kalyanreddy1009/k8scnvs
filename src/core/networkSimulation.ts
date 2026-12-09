// SPDX-License-Identifier: AGPL-3.0-only
import { isRecord } from './model'
import { toSimulationGraph } from './workloadSimulation'
import type { AnalysisResult, ResourceNode } from './model'
import type { SimulationResult, SimulationStep } from './simulationTypes'

function unique(nodes: ResourceNode[]): ResourceNode[] {
  return [...new Map(nodes.map((node) => [node.id, node])).values()]
}

function portEvidence(services: ResourceNode[]): string[] {
  return services.flatMap((service) => {
    if (!isRecord(service.raw?.spec) || !Array.isArray(service.raw.spec.ports)) return []
    return service.raw.spec.ports.filter(isRecord).map((port) =>
      `${service.name}: port ${String(port.port)} → targetPort ${String(port.targetPort ?? port.port)} / ${String(port.protocol ?? 'TCP')}`)
  })
}

export function simulateNetworking(analysis: AnalysisResult, resourceId?: string): SimulationResult {
  const graph = toSimulationGraph(analysis.graph)
  const byId = new Map(graph.nodes.map((node) => [node.id, node]))
  const entry = resourceId
    ? byId.get(resourceId)
    : graph.nodes.find((node) => ['Ingress', 'Gateway', 'HTTPRoute', 'GRPCRoute', 'Service'].includes(node.kind))
  const backendEdges = entry
    ? graph.edges.filter((edge) => edge.source === entry.id && byId.get(edge.target)?.kind === 'Service')
    : []
  const services = entry?.kind === 'Service' ? [entry] : unique(backendEdges.flatMap((edge) => {
    const service = byId.get(edge.target)
    return service ? [service] : []
  }))
  const serviceIds = new Set(services.map((node) => node.id))
  const slices = unique(graph.edges.flatMap((edge) => {
    const slice = byId.get(edge.source)
    return slice?.kind === 'EndpointSlice' && serviceIds.has(edge.target) ? [slice] : []
  }))
  const pods = unique(graph.edges.flatMap((edge) => {
    const pod = byId.get(edge.target)
    if (!serviceIds.has(edge.source) || edge.type !== 'selector') return []
    if (pod?.kind === 'Pod') return [pod]
    if (pod?.kind === 'PodGroup') return pod.members ?? []
    return []
  }))
  const steps: SimulationStep[] = [
    {
      id: 'entry', title: 'Entry point', status: entry ? 'expected' : 'blocked',
      explanation: entry
        ? `${entry.kind} "${entry.name}" is the simulated entry point for External Client traffic.`
        : `not found in this project: Ingress, Gateway, Route, or Service "${resourceId ?? 'default selection'}".`,
      evidence: entry ? [`${entry.kind} ${entry.namespace}/${entry.name}`] : ['Choose an actual declared entry resource.'],
    },
    {
      id: 'backend', title: 'Service backend', status: services.length > 0 ? 'expected' : 'blocked',
      explanation: services.length > 0
        ? `The intended backend is ${services.map((service) => `Service "${service.name}"`).join(', ')}.`
        : 'not found in this project: a resolved Service backend is required for this request path.',
      evidence: services.length > 0 ? services.map((service) => `Service ${service.namespace}/${service.name}`) : ['No resolved backend edge exists.'],
    },
    {
      id: 'endpoints', title: 'EndpointSlice', status: slices.length > 0 ? 'expected' : 'blocked',
      explanation: slices.length > 0
        ? 'Declared EndpointSlices are linked to the backend Service. Their conditions are declarations, not live readiness.'
        : 'not found in this project: an EndpointSlice linked to the backend Service is required for the complete lesson path.',
      evidence: slices.length > 0 ? slices.map((slice) => `${slice.name} → ${services.map((service) => service.name).join(', ')}`) : ['No linked EndpointSlice exists.'],
    },
    {
      id: 'pods', title: 'Pod selection', status: pods.length > 0 ? 'expected' : 'blocked',
      explanation: pods.length > 0
        ? `Service selectors resolve to ${pods.length} expected or declared Pod${pods.length === 1 ? '' : 's'} in the real graph.`
        : 'not found in this project: no same-namespace Pod satisfies the backend Service selector.',
      evidence: pods.length > 0 ? pods.map((pod) => `Pod ${pod.namespace}/${pod.name}`) : ['No selector edge reaches a Pod.'],
    },
    {
      id: 'ports', title: 'Ports and protocol', status: portEvidence(services).length > 0 ? 'expected' : 'unknown',
      explanation: 'Port and targetPort values are copied from the actual Service declarations; they do not prove that a process listens or a connection succeeds.',
      evidence: portEvidence(services).length > 0 ? portEvidence(services) : ['No Service port declaration is available.'],
    },
    {
      id: 'traffic', title: 'Live traffic', status: 'unknown',
      explanation: 'DNS, controller programming, endpoint readiness, NetworkPolicy enforcement, packets, latency, and connection errors remain unknown.',
      evidence: ['No real request is sent.'],
    },
  ]
  const complete = Boolean(entry && services.length > 0 && slices.length > 0 && pods.length > 0)
  return {
    scenario: 'networking', label: 'Simulated',
    summary: complete
      ? `Simulated networking produces ${pods.length} intended request path${pods.length === 1 ? '' : 's'} from ${entry!.kind} "${entry!.name}"; live traffic remains unknown.`
      : 'Simulated request path is blocked by one or more missing hops; live traffic is not inferred.',
    graph, steps, sourceResourceId: entry?.id ?? resourceId,
  }
}
