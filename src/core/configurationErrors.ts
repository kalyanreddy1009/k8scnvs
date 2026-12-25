// SPDX-License-Identifier: AGPL-3.0-only
import { getKindModule } from './registry'
import { displayName, isRecord, resourceId } from './model'
import { toSimulationGraph } from './workloadSimulation'
import type { AnalysisResult, NormalizedResource, ResourceNode } from './model'
import type { SimulationResult, SimulationStep } from './simulationTypes'

function podSpecs(resources: NormalizedResource[]): Array<{ owner: NormalizedResource; spec: Record<string, unknown> }> {
  return resources.flatMap((owner) => {
    if (owner.kind === 'Pod') return [{ owner, spec: owner.spec }]
    const template = podOwner(owner).template
    return isRecord(template) && isRecord(template.spec) ? [{ owner, spec: template.spec }] : []
  })
}

/** The part that holds the Pod template. A CronJob keeps it one level deeper, in its Job. */
function podOwner(resource: NormalizedResource): Record<string, unknown> {
  const { jobTemplate } = resource.spec
  return isRecord(jobTemplate) && isRecord(jobTemplate.spec) ? jobTemplate.spec : resource.spec
}

function addStep(steps: SimulationStep[], step: SimulationStep): void {
  if (!steps.some((candidate) => candidate.id === step.id)) steps.push(step)
}

function checkKeyReferences(
  value: unknown,
  resources: Map<string, NormalizedResource>,
  steps: SimulationStep[],
  path: string,
): void {
  if (Array.isArray(value)) {
    value.forEach((entry, index) => checkKeyReferences(entry, resources, steps, `${path}[${index}]`))
    return
  }
  if (!isRecord(value)) return
  for (const [field, kind] of [['configMapKeyRef', 'ConfigMap'], ['secretKeyRef', 'Secret']] as const) {
    const reference = value[field]
    if (!isRecord(reference) || typeof reference.name !== 'string' || typeof reference.key !== 'string') continue
    const target = [...resources.values()].find((resource) => resource.kind === kind && resource.name === reference.name)
    if (!target) continue
    const keys = new Set([
      ...(isRecord(target.raw.data) ? Object.keys(target.raw.data) : []),
      ...(isRecord(target.raw.stringData) ? Object.keys(target.raw.stringData) : []),
    ])
    if (!keys.has(reference.key)) {
      addStep(steps, {
        id: `missing-key-${kind}-${reference.name}-${reference.key}-${path}`,
        title: `Missing ${kind} key`, status: 'blocked',
        explanation: `not found in this project: key "${reference.key}" in ${kind} "${reference.name}" at ${path}. The application may fail to start or receive incomplete configuration.`,
        evidence: [`Available keys: ${[...keys].sort().join(', ') || 'none'}`],
      })
    }
  }
  for (const [field, kind] of [['configMap', 'ConfigMap'], ['secret', 'Secret']] as const) {
    const reference = value[field]
    if (!isRecord(reference) || typeof reference.name !== 'string' || !Array.isArray(reference.items)) continue
    const target = [...resources.values()].find((resource) => resource.kind === kind && resource.name === reference.name)
    if (!target) continue
    const keys = new Set([
      ...(isRecord(target.raw.data) ? Object.keys(target.raw.data) : []),
      ...(isRecord(target.raw.stringData) ? Object.keys(target.raw.stringData) : []),
    ])
    for (const item of reference.items) {
      if (!isRecord(item) || typeof item.key !== 'string' || keys.has(item.key)) continue
      addStep(steps, {
        id: `missing-key-${kind}-${reference.name}-${item.key}-${path}`,
        title: `Missing ${kind} key`, status: 'blocked',
        explanation: `not found in this project: key "${item.key}" in ${kind} "${reference.name}" at ${path}. The expected volume content is incomplete.`,
        evidence: [`Available keys: ${[...keys].sort().join(', ') || 'none'}`],
      })
    }
  }
  for (const [key, entry] of Object.entries(value)) checkKeyReferences(entry, resources, steps, `${path}.${key}`)
}

export function simulateConfigurationErrors(analysis: AnalysisResult): SimulationResult {
  const graph = toSimulationGraph(analysis.graph)
  const resources = new Map(analysis.resources.map((resource) => [resource.id, resource]))
  const steps: SimulationStep[] = []

  for (const source of analysis.resources) {
    const module = getKindModule(source.apiVersion, source.kind)
    if (!module) continue
    for (const reference of module.references(source, analysis.resources)) {
      if (reference.type === 'selector') continue
      const targetId = resourceId(reference.target.apiVersion, reference.target.kind, reference.target.namespace, reference.target.name)
      if (resources.has(targetId)) continue
      const wrongNamespace = analysis.resources.find((candidate) => candidate.kind === reference.target.kind &&
        candidate.name === reference.target.name && candidate.namespace !== reference.target.namespace)
      const title = wrongNamespace ? 'Wrong namespace' : `Missing ${reference.target.kind}`
      addStep(steps, {
        id: `missing-reference-${source.id}-${reference.path}`,
        title, status: reference.optional ? 'unknown' : 'blocked',
        explanation: wrongNamespace
          ? `not found in this project: ${reference.target.kind} "${reference.target.name}" in namespace "${reference.target.namespace || 'default'}" at ${reference.path}. A same-named object exists in namespace "${wrongNamespace.namespace}"; names alone do not cross namespace boundaries.`
          : `not found in this project: ${reference.target.kind} "${reference.target.name}" at ${reference.path}. The dependent configuration cannot be resolved.`,
        evidence: [`Source: ${source.kind} "${displayName(source)}"`, `Reference path: ${reference.path}`],
      })
    }
  }

  for (const resource of analysis.resources.filter((candidate) => candidate.kind === 'PersistentVolumeClaim' || candidate.kind === 'PersistentVolume')) {
    const className = resource.spec.storageClassName
    if (typeof className !== 'string' || className === '' || analysis.resources.some((candidate) => candidate.kind === 'StorageClass' && candidate.name === className)) continue
    addStep(steps, {
      id: `storage-class-${resource.id}`, title: 'Missing StorageClass', status: 'unknown',
      explanation: `not found in this project: StorageClass "${className}" referenced by ${resource.kind} "${displayName(resource)}" at spec.storageClassName. Provisioning behavior is unknown without that class or a live default.`,
      evidence: ['The named class is not declared in this project.'],
    })
  }

  for (const service of analysis.resources.filter((resource) => resource.kind === 'Service')) {
    const selector = isRecord(service.spec.selector) ? service.spec.selector : {}
    if (Object.keys(selector).length > 0 && !graph.edges.some((edge) => edge.source === service.id && edge.type === 'selector')) {
      addStep(steps, {
        id: `selector-${service.id}`, title: 'Selector mismatch', status: 'blocked',
        explanation: `Service "${displayName(service)}" selects no declared or expected Pod in namespace "${service.namespace}". The intended Service → Pod path is disconnected; live traffic is unknown.`,
        evidence: [`Selector: ${JSON.stringify(selector)}`, 'No same-namespace selector edges.'],
      })
    }
    const selectedPods = graph.edges.filter((edge) => edge.source === service.id && edge.type === 'selector')
      .flatMap((edge) => {
        const pod = graph.nodes.find((node) => node.id === edge.target)
        return pod ? [pod] : []
      })
    const ports = Array.isArray(service.spec.ports) ? service.spec.ports : []
    for (const [index, port] of ports.entries()) {
      if (!isRecord(port)) continue
      const targetPort = port.targetPort ?? port.port
      const available = selectedPods.flatMap((pod: ResourceNode) => pod.containers.flatMap((container) => container.ports))
      const matches = typeof targetPort === 'number'
        ? available.some((candidate) => candidate.containerPort === targetPort)
        : available.some((candidate) => candidate.name === targetPort)
      if (selectedPods.length > 0 && !matches) {
        addStep(steps, {
          id: `target-port-${service.id}-${index}`, title: 'Port resolution', status: 'blocked',
          explanation: `Service "${displayName(service)}" targetPort "${String(targetPort)}" matches no declared selected-Pod container port. This does not prove that no process listens, but the configuration needs review.`,
          evidence: [`Available container ports: ${available.map((port) => `${port.name ? `${port.name}:` : ''}${port.containerPort}`).join(', ') || 'none'}`],
        })
      }
    }
  }

  for (const { owner, spec } of podSpecs(analysis.resources)) {
    checkKeyReferences(spec, resources, steps, `${owner.kind} "${displayName(owner)}" spec`)
    const containers = Array.isArray(spec.containers) ? spec.containers : []
    const missingRequests: string[] = []
    const images = new Set<string>()
    for (const container of containers) {
      if (!isRecord(container)) continue
      if (typeof container.image === 'string' && container.image !== '') images.add(container.image)
      const ports = Array.isArray(container.ports) ? container.ports : []
      for (const port of ports) {
        if (!isRecord(port)) continue
        const value = port.containerPort
        if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 65535) {
          addStep(steps, {
            id: `container-port-${owner.id}-${String(container.name)}-${String(value)}`,
            title: 'Container port', status: 'blocked',
            explanation: `${owner.kind} "${displayName(owner)}" container "${String(container.name ?? 'unnamed')}" declares invalid containerPort "${String(value)}". Use an integer from 1 to 65535.`,
            evidence: ['The container cannot use this value as a valid declared port.'],
          })
        }
      }
      const requests = isRecord(container.resources) && isRecord(container.resources.requests) ? container.resources.requests : {}
      const missing = ['cpu', 'memory'].filter((key) => requests[key] === undefined)
      if (missing.length > 0) missingRequests.push(`${String(container.name ?? 'unnamed')}: ${missing.join(', ')}`)
    }
    if (missingRequests.length > 0) {
      addStep(steps, {
        id: `requests-${owner.id}`, title: 'Resource requests', status: 'unknown',
        explanation: `${owner.kind} "${displayName(owner)}" has containers without CPU or memory requests. This limits scheduling/capacity analysis but is not automatically a scheduling failure.`,
        evidence: missingRequests,
      })
    }
    if (images.size > 0) {
      addStep(steps, {
        id: `images-${owner.id}`, title: 'Image pull uncertainty', status: 'unknown',
        explanation: `${owner.kind} "${displayName(owner)}" declares container images. Registry access, tags, credentials, and ImagePullBackOff events require live infrastructure and remain unknown.`,
        evidence: [...images].map((image) => `Image: ${image}`),
      })
    }
  }

  if (steps.length === 0) {
    steps.push({
      id: 'configuration-review', title: 'Configuration review', status: 'expected',
      explanation: 'No covered static configuration error was found. Runtime readiness, image pulls, traffic, and binding remain unknown.',
      evidence: ['No error is inferred from absence of live state.'],
    })
  }
  const blocked = steps.filter((step) => step.status === 'blocked').length
  const unknown = steps.filter((step) => step.status === 'unknown').length
  return {
    scenario: 'configuration-errors', label: 'Simulated',
    summary: `Simulated configuration review finds ${blocked} blocked issue${blocked === 1 ? '' : 's'} and ${unknown} area${unknown === 1 ? '' : 's'} with unknown runtime behavior.`,
    graph, steps,
  }
}
