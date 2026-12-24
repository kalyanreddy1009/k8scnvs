// SPDX-License-Identifier: AGPL-3.0-only
import { daemonSetAwaitingNodes } from './kinds/expansion'
import { isServiceBackend } from './kinds/references'
import { isRecord, stringRecord } from './model'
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

type Destination = 'pods' | 'external' | 'manual' | 'daemonset' | 'unmatched'

const quoted = (nodes: ResourceNode[]): string => nodes.map((node) => `Service "${node.name}"`).join(', ')

/** Backend ports named by an Ingress or route, whichever shape it uses. */
function backendPorts(value: unknown): Array<{ service: string; namespace?: string; port: string | number }> {
  if (Array.isArray(value)) return value.flatMap(backendPorts)
  if (!isRecord(value) || !isServiceBackend(value)) return []
  const nested = Object.values(value).flatMap(backendPorts)
  const port = isRecord(value.port) ? value.port.number ?? value.port.name : value.port
  if (typeof value.name !== 'string' || (typeof port !== 'number' && typeof port !== 'string')) return nested
  return [...nested, { service: value.name, namespace: typeof value.namespace === 'string' ? value.namespace : undefined, port }]
}

function backendsOf(node: ResourceNode): ReturnType<typeof backendPorts> {
  const spec = isRecord(node.raw?.spec) ? node.raw.spec : {}
  return backendPorts([spec.defaultBackend, spec.backendRefs, ...(Array.isArray(spec.rules)
    ? spec.rules.filter(isRecord).map((rule) => [rule.http, rule.backendRefs])
    : [])])
}

/** Backends of a kind other than Service, which this project cannot follow. */
function otherBackends(node: ResourceNode): string[] {
  const spec = isRecord(node.raw?.spec) ? node.raw.spec : {}
  const lists = [spec.backendRefs, ...(Array.isArray(spec.rules) ? spec.rules.filter(isRecord).map((rule) => rule.backendRefs) : [])]
  return lists.flatMap((list) => Array.isArray(list) ? list.filter(isRecord) : [])
    .filter((backend) => !isServiceBackend(backend))
    .map((backend) => `${String(backend.kind ?? 'Backend')} "${String(backend.name)}"`)
}

function unexposedPorts(senders: ResourceNode[], services: ResourceNode[]): string[] {
  return senders.flatMap((sender) => backendsOf(sender).flatMap((backend) => {
    const service = services.find((candidate) => candidate.name === backend.service && candidate.namespace === (backend.namespace ?? sender.namespace))
    const ports = isRecord(service?.raw?.spec) && Array.isArray(service.raw.spec.ports) ? service.raw.spec.ports.filter(isRecord) : []
    if (!service || ports.length === 0 || ports.some((port) => port.port === backend.port || port.name === backend.port)) return []
    return [`${sender.kind} "${sender.name}" sends to port ${backend.port} of Service "${service.name}", which exposes only ${ports.map((port) => String(port.port)).join(', ')}.`]
  }))
}

export function simulateNetworking(analysis: AnalysisResult, resourceId?: string): SimulationResult {
  const graph = toSimulationGraph(analysis.graph)
  const byId = new Map(graph.nodes.map((node) => [node.id, node]))
  const entry = resourceId
    ? byId.get(resourceId)
    : graph.nodes.find((node) => ['Ingress', 'Gateway', 'HTTPRoute', 'GRPCRoute', 'Service'].includes(node.kind))
  // A Gateway names no backends itself; the routes attached to it do.
  const routeIds = entry?.kind === 'Gateway'
    ? graph.edges.filter((edge) => edge.target === entry.id && /Route$/.test(byId.get(edge.source)?.kind ?? '')).map((edge) => edge.source)
    : []
  const senders = new Set([...(entry ? [entry.id] : []), ...routeIds])
  const backendEdges = graph.edges.filter((edge) => senders.has(edge.source) && byId.get(edge.target)?.kind === 'Service')
  const services = entry?.kind === 'Service' ? [entry] : unique(backendEdges.flatMap((edge) => {
    const service = byId.get(edge.target)
    return service ? [service] : []
  }))
  const serviceIds = new Set(services.map((node) => node.id))
  const slices = unique(graph.edges.flatMap((edge) => {
    const slice = byId.get(edge.source)
    return slice?.kind === 'EndpointSlice' && serviceIds.has(edge.target) ? [slice] : []
  }))
  const podsBehind = (service: ResourceNode): ResourceNode[] => graph.edges.flatMap((edge) => {
    const pod = edge.source === service.id && edge.type === 'selector' ? byId.get(edge.target) : undefined
    if (pod?.kind === 'Pod') return [pod]
    return pod?.kind === 'PodGroup' ? pod.members ?? [] : []
  })
  const pods = unique(services.flatMap(podsBehind))
  const destinationOf = (service: ResourceNode): Destination => {
    const spec = isRecord(service.raw?.spec) ? service.raw.spec : {}
    if (spec.type === 'ExternalName') return 'external'
    if (!isRecord(spec.selector) || Object.keys(spec.selector).length === 0) return 'manual'
    if (podsBehind(service).length > 0) return 'pods'
    return daemonSetAwaitingNodes(stringRecord(spec.selector), service.namespace, analysis.resources) ? 'daemonset' : 'unmatched'
  }
  const leadingTo = (destination: Destination) => services.filter((service) => destinationOf(service) === destination)
  const external = leadingTo('external')
  const manual = leadingTo('manual')
  const daemonSets = leadingTo('daemonset')
  const unmatched = leadingTo('unmatched')
  const missing = unique(graph.edges.flatMap((edge) => {
    const target = byId.get(edge.target)
    return senders.has(edge.source) && edge.type === 'unresolved' && target?.id.startsWith('/Service/') ? [target] : []
  }))
  const sending = graph.nodes.filter((node) => senders.has(node.id))
  const wrongPorts = unexposedPorts(sending, services)
  const others = sending.flatMap(otherBackends)
  const intended = [...services.map((service) => `Service "${service.name}"`), ...others].join(', ')
  const backendFound = services.length + others.length > 0 && missing.length === 0
  const podsBlocked = services.length + others.length === 0 || unmatched.length > 0
  const podStatus = podsBlocked ? 'blocked' : pods.length > 0 ? 'expected' : 'unknown'
  // Kubernetes writes EndpointSlices for any Service with a selector, so manifests rarely declare them.
  const automaticSlices = pods.length > 0 && !podsBlocked
  const endpointStatus = podStatus === 'unknown' && slices.length > 0 ? 'expected' : podStatus
  const outsideReason = [
    ...(external.length > 0 ? [`${quoted(external)} is an alias for an external DNS name, so it has no Pods or EndpointSlices.`] : []),
    ...(manual.length > 0 ? [`${quoted(manual)} has no selector, so its EndpointSlices are managed separately.`] : []),
    ...(daemonSets.length > 0 ? [`${quoted(daemonSets)} selects a DaemonSet, which runs one Pod on each eligible Node. This project declares no Nodes, so their number is unknown.`] : []),
    ...(others.length > 0 ? [`${others.join(', ')} is not a Service, so what it leads to is unknown.`] : []),
  ].join(' ')
  const steps: SimulationStep[] = [
    {
      id: 'entry', title: 'Entry point', status: entry ? 'expected' : 'blocked',
      explanation: entry
        ? `${entry.kind} "${entry.name}" is the simulated entry point for External Client traffic.`
        : `not found in this project: Ingress, Gateway, Route, or Service "${resourceId ?? 'default selection'}".`,
      evidence: entry ? [`${entry.kind} ${entry.namespace}/${entry.name}`] : ['Choose an actual declared entry resource.'],
    },
    {
      id: 'backend', title: 'Service backend', status: backendFound ? 'expected' : 'blocked',
      explanation: missing.length > 0
        ? `Service ${missing.map((target) => `"${target.name.split(' — ')[0]}"`).join(', ')} cannot be resolved: it is not found in this project, or a reference to its namespace is not granted.`
        : intended
          ? `The intended backend is ${intended}.`
          : 'not found in this project: a resolved Service backend is required for this request path.',
      evidence: intended ? [...services.map((service) => `Service ${service.namespace}/${service.name}`), ...others] : ['No resolved backend edge exists.'],
    },
    {
      id: 'endpoints', title: 'EndpointSlice', status: endpointStatus,
      explanation: podsBlocked
        ? 'not found in this project: a backend Service has no Pod to list in an EndpointSlice.'
        : slices.length > 0
          ? 'Declared EndpointSlices are linked to the backend Service. Their conditions are declarations, not live readiness.'
          : automaticSlices
            ? ['Kubernetes creates EndpointSlices for a Service with a selector, so none has to be declared. Their live contents remain unknown.', outsideReason].join(' ').trim()
            : outsideReason,
      evidence: slices.length > 0 ? slices.map((slice) => `${slice.name} → ${services.map((service) => service.name).join(', ')}`) : [automaticSlices ? 'Created automatically from the Service selector.' : 'No linked EndpointSlice exists.'],
    },
    {
      id: 'pods', title: 'Pod selection', status: podStatus,
      explanation: unmatched.length > 0
        ? `not found in this project: no same-namespace Pod satisfies the selector of ${quoted(unmatched)}.`
        : pods.length > 0
          ? `Service selectors resolve to ${pods.length} expected or declared Pod${pods.length === 1 ? '' : 's'} in the real graph.`
          : podsBlocked
            ? 'not found in this project: no same-namespace Pod satisfies the backend Service selector.'
            : outsideReason,
      evidence: pods.length > 0 ? pods.map((pod) => `Pod ${pod.namespace}/${pod.name}`) : ['No selector edge reaches a Pod.'],
    },
    {
      id: 'ports', title: 'Ports and protocol', status: wrongPorts.length > 0 ? 'blocked' : portEvidence(services).length > 0 ? 'expected' : 'unknown',
      explanation: wrongPorts.length > 0 ? wrongPorts.join(' ') : 'Port and targetPort values are copied from the actual Service declarations; they do not prove that a process listens or a connection succeeds.',
      evidence: portEvidence(services).length > 0 ? portEvidence(services) : ['No Service port declaration is available.'],
    },
    {
      id: 'traffic', title: 'Live traffic', status: 'unknown',
      explanation: 'DNS, controller programming, endpoint readiness, NetworkPolicy enforcement, packets, latency, and connection errors remain unknown.',
      evidence: ['No real request is sent.'],
    },
  ]
  const open = Boolean(entry && backendFound && !podsBlocked && wrongPorts.length === 0)
  return {
    scenario: 'networking', label: 'Simulated',
    summary: open && pods.length === 0
      ? `Simulated networking reaches ${intended}, whose Pods or addresses this project does not show; where it leads remains unknown.`
      : open
        ? `Simulated networking produces ${pods.length} intended request path${pods.length === 1 ? '' : 's'} from ${entry!.kind} "${entry!.name}"; live traffic remains unknown.`
        : !entry && !resourceId
          ? 'Simulated networking has no Ingress, Gateway, Route, or Service to evaluate.'
          : 'Simulated request path is blocked by one or more missing hops; live traffic is not inferred.',
    graph, steps, sourceResourceId: entry?.id ?? resourceId,
  }
}
