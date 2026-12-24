// SPDX-License-Identifier: AGPL-3.0-only
import { deploymentReplicas } from './parser'
import { getKindModule } from './registry'
import { daemonSetAwaitingNodes } from './kinds/expansion'
import { resolveResourceReferences } from './referenceEngine'

import { redactResource } from './redaction'

import { formatLabels, matchesLabels, relationship } from './relationships'

import { categoryForKind, deploymentTemplate, displayName, isCoreService, isRecord, isSelectorWorkload, stringRecord, summarizeContainers } from './model'

import type { Diagnostic, NormalizedResource, ResourceGraph, ResourceNode, ResourceRelationship } from './model'

// shortcut: cap expected Pod expansion per Deployment; replace with grouped rendering for larger topologies.
const MAX_EXPECTED_PODS = 100
const POD_GROUP_THRESHOLD = 10
const MAX_TOTAL_EXPECTED_NODES = 500

function validateServicePortDefinitions(service: NormalizedResource, diagnostics: Diagnostic[]): void {
  if (service.spec.ports === undefined || service.spec.ports === null) return
  if (!Array.isArray(service.spec.ports)) {
    diagnostics.push({
      id: `service-ports-${service.id}`,
      severity: 'error',
      message: `Service "${displayName(service)}" spec.ports must be an array.`,
      ...service.source,
      path: 'spec.ports',
      resourceId: service.id,
    })
    return
  }

  for (const [index, port] of service.spec.ports.entries()) {
    const path = `spec.ports[${index}]`
    if (!isRecord(port)) {
      diagnostics.push({
        id: `service-port-${service.id}-${index}`,
        severity: 'error',
        message: `Service "${displayName(service)}" ${path} must be a mapping.`,
        ...service.source,
        path,
        resourceId: service.id,
      })
      continue
    }
    if (typeof port.port !== 'number' || !Number.isInteger(port.port) || port.port < 1 || port.port > 65535) {
      diagnostics.push({
        id: `service-port-number-${service.id}-${index}`,
        severity: 'error',
        message: `Service "${displayName(service)}" ${path}.port must be an integer from 1 to 65535.`,
        ...service.source,
        path: `${path}.port`,
        resourceId: service.id,
      })
    }

    const targetPort = port.targetPort ?? port.port
    if (typeof targetPort === 'number') {
      if (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
        diagnostics.push({
          id: `service-target-port-number-${service.id}-${index}`,
          severity: 'error',
          message: `Service "${displayName(service)}" ${path}.targetPort must be an integer from 1 to 65535.`,
          ...service.source,
          path: `${path}.targetPort`,
          resourceId: service.id,
        })
      }
    } else if (typeof targetPort === 'string') {
      if (!/^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(targetPort) || targetPort.length > 63) {
        diagnostics.push({
          id: `service-target-port-name-${service.id}-${index}`,
          severity: 'error',
          message: `Service "${displayName(service)}" ${path}.targetPort must be a valid non-empty port name.`,
          ...service.source,
          path: `${path}.targetPort`,
          resourceId: service.id,
        })
      }
    } else {
      diagnostics.push({
        id: `service-target-port-type-${service.id}-${index}`,
        severity: 'error',
        message: `Service "${displayName(service)}" ${path}.targetPort must be a number or a non-empty port name.`,
        ...service.source,
        path: `${path}.targetPort`,
        resourceId: service.id,
      })
    }
  }
}

function validateServiceTargetResolution(
  service: NormalizedResource,
  matchingPods: ResourceNode[],
  diagnostics: Diagnostic[],
): void {
  if (!Array.isArray(service.spec.ports) || matchingPods.length === 0) return
  const containerPorts = matchingPods.flatMap((pod) =>
    pod.containers.flatMap((container) => container.ports),
  )

  for (const [index, port] of service.spec.ports.entries()) {
    if (!isRecord(port)) continue
    const targetPort = port.targetPort ?? port.port
    if (typeof targetPort === 'number' && !containerPorts.some((candidate) => candidate.containerPort === targetPort)) {
      diagnostics.push({
        id: `service-target-port-mismatch-${service.id}-${index}`,
        severity: 'warning',
        message: `Service "${displayName(service)}" targetPort ${targetPort} does not match any declared containerPort on selected Pods; containerPort is informational and a process may still listen on that port.`,
        ...service.source,
        path: `spec.ports[${index}].targetPort`,
        resourceId: service.id,
      })
    }
    if (typeof targetPort === 'string' && !containerPorts.some((candidate) => candidate.name === targetPort)) {
      diagnostics.push({
        id: `service-target-port-unresolved-${service.id}-${index}`,
        severity: 'warning',
        message: `Unresolved named targetPort "${targetPort}" on Service "${displayName(service)}": no selected Pod container declares that port name.`,
        ...service.source,
        path: `spec.ports[${index}].targetPort`,
        resourceId: service.id,
      })
    }
  }
}

export function buildResourceGraph(
  resources: NormalizedResource[],
  initialDiagnostics: Diagnostic[] = [],
): ResourceGraph {
  const diagnostics = [...initialDiagnostics]
  const nodes: ResourceNode[] = []
  const edges: ResourceRelationship[] = []
  const nodesById = new Map<string, ResourceNode>()
  const deploymentReplicaCounts = new Map<string, number>()

  for (const resource of resources) {
    const node: ResourceNode = {
      id: resource.id,
      kind: resource.kind,
      name: resource.name,
      namespace: resource.namespace,
      scope: resource.scope,
      category: categoryForKind(resource.kind),
      provenance: 'declared',
      source: { ...resource.source },
      labels: { ...resource.labels },
      containers: resource.kind === 'Pod' ? summarizeContainers(resource.spec) : [],
      raw: redactResource(resource.raw),
      synthetic: false,
      ...(resource.nameIsPlaceholder ? { nameIsPlaceholder: true } : {}),
    }

    if (isSelectorWorkload(resource) && resource.kind === 'Deployment') {
      const replicas = deploymentReplicas(resource, diagnostics)
      if (replicas !== undefined) {
        node.replicas = replicas
        deploymentReplicaCounts.set(resource.id, replicas)
      }
    }

    nodes.push(node)
    nodesById.set(node.id, node)
  }

  let expectedNodeCount = 0
  let globalCapWarningEmitted = false
  for (const deployment of resources) {
    if (!isSelectorWorkload(deployment) || deployment.kind !== 'Deployment') continue
    const replicas = deploymentReplicaCounts.get(deployment.id)
    if (replicas === undefined) continue

    const template = deploymentTemplate(deployment)
    const replicaSetId = `${deployment.id}/expected-replicaset`
    const replicaSet: ResourceNode = {
      id: replicaSetId,
      resourceId: deployment.id,
      kind: 'ReplicaSet',
      name: `${deployment.name} · expected ReplicaSet`,
      namespace: deployment.namespace,
      scope: deployment.scope,
      category: 'workload',
      provenance: 'expected',
      source: { ...deployment.source },
      labels: { ...template.labels },
      replicas,
      containers: [],
      synthetic: true,
    }
    nodes.push(replicaSet)
    nodesById.set(replicaSetId, replicaSet)
    edges.push(
      relationship(
        deployment.id,
        replicaSetId,
        'inferred',
        'expects ReplicaSet',
        `Expected controller behaviour: Deployment "${displayName(deployment)}" creates a ReplicaSet; this is not an observed object.`,
      ),
    )

    const remainingBudget = Math.max(0, MAX_TOTAL_EXPECTED_NODES - expectedNodeCount - 1)
    const renderedPods = Math.min(replicas, MAX_EXPECTED_PODS, remainingBudget)
    if (renderedPods <= 0 && remainingBudget <= 0) {
      nodes.pop()
      nodesById.delete(replicaSetId)
      edges.pop()
      if (!globalCapWarningEmitted) {
        diagnostics.push({
          id: 'global-expected-node-cap',
          severity: 'warning',
          message: `The global expected-node cap of ${MAX_TOTAL_EXPECTED_NODES} was reached; additional expected resources are omitted.`,
        })
        globalCapWarningEmitted = true
      }
      continue
    }
    expectedNodeCount += renderedPods + 1

    const expectedPods: ResourceNode[] = Array.from({ length: renderedPods }, (_, index) => ({
      id: `${deployment.id}/expected-pod-${index + 1}`,
      resourceId: deployment.id,
      kind: 'Pod',
      name: `${deployment.name} · expected Pod ${index + 1}`,
      namespace: deployment.namespace,
      scope: deployment.scope,
      category: 'workload',
      provenance: 'expected',
      source: { ...deployment.source },
      labels: { ...template.labels },
      containers: template.containers.map((container) => ({
        ...container,
        ports: container.ports.map((port) => ({ ...port })),
      })),
      synthetic: true,
    }))

    if (renderedPods > POD_GROUP_THRESHOLD) {
      const groupId = `${deployment.id}/expected-pod-group`
      const group: ResourceNode = {
        id: groupId,
        resourceId: deployment.id,
        kind: 'PodGroup',
        name: `${deployment.name} · ${renderedPods} expected Pods`,
        namespace: deployment.namespace,
        scope: deployment.scope,
        category: 'workload',
        provenance: 'expected',
        source: { ...deployment.source },
        labels: { ...template.labels },
        replicas: renderedPods,
        memberCount: renderedPods,
        members: expectedPods,
        containers: [],
        synthetic: true,
      }
      nodes.push(group)
      nodesById.set(groupId, group)
      edges.push(
        relationship(
          replicaSetId,
          groupId,
          'inferred',
          `expects ${renderedPods} Pods`,
          `Expected controller behaviour: the ReplicaSet for Deployment "${displayName(deployment)}" maintains this expandable group of ${renderedPods} expected Pods; they are not observed objects.`,
        ),
      )
    } else {
      for (const pod of expectedPods) {
        nodes.push(pod)
        nodesById.set(pod.id, pod)
        edges.push(
          relationship(
            replicaSetId,
            pod.id,
            'inferred',
            'expects Pod',
            `Expected controller behaviour: the ReplicaSet for Deployment "${displayName(deployment)}" maintains this Pod; it is not an observed object.`,
          ),
        )
      }
    }

    if (replicas > renderedPods) {
      const globallyCapped = renderedPods === remainingBudget && remainingBudget < Math.min(replicas, MAX_EXPECTED_PODS)
      diagnostics.push({
        id: globallyCapped ? `global-expected-node-cap-${deployment.id}` : `deployment-pod-truncation-${deployment.id}`,
        severity: 'warning',
        message: globallyCapped
          ? `The global expected-node cap of ${MAX_TOTAL_EXPECTED_NODES} was reached; additional expected resources are omitted.`
          : `Deployment "${displayName(deployment)}" declares ${replicas} replicas; rendering ${renderedPods} expected Pods and omitting the additional expected Pods.`,
        ...deployment.source,
        resourceId: deployment.id,
      })
    }
  }

  for (const resource of resources) {
    const module = getKindModule(resource.apiVersion, resource.kind)
    if (!module?.expand) continue
    const remainingBudget = Math.max(0, MAX_TOTAL_EXPECTED_NODES - expectedNodeCount)
    const expansion = module.expand(resource, resources, remainingBudget)
    if (expansion.replicas !== undefined) {
      const declared = nodesById.get(resource.id)
      if (declared) declared.replicas = expansion.replicas
    }
    const included = expansion.nodes.slice(0, remainingBudget)
    const includedIds = new Set(included.map((node) => node.id))
    nodes.push(...included)
    for (const node of included) nodesById.set(node.id, node)
    edges.push(...expansion.edges.filter((edge) => includedIds.has(edge.source) && includedIds.has(edge.target)))
    diagnostics.push(...(expansion.diagnostics ?? []))
    expectedNodeCount += included.length
    if ((included.length < expansion.nodes.length || expansion.truncated) && !globalCapWarningEmitted) {
      diagnostics.push({
        id: 'global-expected-node-cap',
        severity: 'warning',
        message: `The global expected-node cap of ${MAX_TOTAL_EXPECTED_NODES} was reached; additional expected resources are omitted.`,
      })
      globalCapWarningEmitted = true
    }
  }

  const pods = nodes.flatMap((node) => node.kind === 'Pod' ? [node] : node.kind === 'PodGroup' ? node.members ?? [] : [])
  const podTargets = new Map<string, string>()
  for (const node of nodes) {
    if (node.kind === 'PodGroup') {
      for (const member of node.members ?? []) podTargets.set(member.id, node.id)
    }
  }
  for (const service of resources) {
    if (!isCoreService(service)) continue

    if (service.spec.type === 'ExternalName') {
      diagnostics.push({
        id: `service-external-name-${service.id}`,
        severity: 'info',
        message: `ExternalName Service "${displayName(service)}" maps its cluster DNS name to ${typeof service.spec.externalName === 'string' ? service.spec.externalName : 'the configured external name'} using a CNAME record; it does not select Pods.`,
        ...service.source,
        resourceId: service.id,
      })
      continue
    }

    validateServicePortDefinitions(service, diagnostics)

    const selector = stringRecord(service.spec.selector)
    if (Object.keys(selector).length === 0) {
      diagnostics.push({
        id: `service-selectorless-${service.id}`,
        severity: 'info',
        message: `Service "${displayName(service)}" has no selector; EndpointSlice objects are not created automatically and must be managed separately.`,
        ...service.source,
        resourceId: service.id,
      })
      continue
    }

    const matchingPods =
      Object.keys(selector).length === 0
        ? []
        : pods.filter(
            (pod) => pod.namespace === service.namespace && matchesLabels(selector, pod.labels),
          )

    validateServiceTargetResolution(service, matchingPods, diagnostics)

    const selectorTargets = new Map<string, ResourceNode>()
    for (const pod of matchingPods) {
      const targetId = podTargets.get(pod.id) ?? pod.id
      if (!selectorTargets.has(targetId)) selectorTargets.set(targetId, pod)
    }

    for (const [targetId, pod] of selectorTargets) {
      const labels = formatLabels(selector)
      const isGroup = podTargets.get(pod.id) === targetId
      edges.push(
        relationship(
          service.id,
          targetId,
          'selector',
          `selects ${labels}`,
          isGroup
            ? `Service "${displayName(service)}" selects an expandable group of expected Pods using matched labels ${labels} in the same namespace.`
            : `Service "${displayName(service)}" selects Pod "${displayName(pod)}" in the same namespace using matched labels ${labels}.`,
          { ...selector },
        ),
      )
    }

    const daemonSet = matchingPods.length === 0 ? daemonSetAwaitingNodes(selector, service.namespace, resources) : undefined
    if (daemonSet) {
      diagnostics.push({
        id: `service-daemonset-${service.id}`,
        severity: 'info',
        message: `Service "${displayName(service)}" selects the Pods of DaemonSet "${displayName(daemonSet)}"; none are shown because this project declares no Nodes.`,
        ...service.source,
        resourceId: service.id,
      })
    } else if (matchingPods.length === 0) {
      const scaledToZero = resources.some((workload) =>
        isSelectorWorkload(workload) &&
        workload.kind === 'Deployment' &&
        workload.namespace === service.namespace &&
        workload.spec.replicas === 0 &&
        matchesLabels(selector, deploymentTemplate(workload).labels),
      )
      diagnostics.push({
        id: scaledToZero ? `service-scaled-zero-${service.id}` : `service-no-matching-pods-${service.id}`,
        severity: 'warning',
        message: scaledToZero
          ? `Service "${displayName(service)}" selector ${formatLabels(selector)} matched no declared or expected Pods because the matching workload is scaled to 0.`
          : `Service "${displayName(service)}" selector ${formatLabels(selector)} matched no declared or expected Pods in its namespace.`,
        ...service.source,
        resourceId: service.id,
      })
    }
  }

  const referenced = resolveResourceReferences(resources, nodes, diagnostics)
  return { nodes: referenced.nodes, edges: [...edges, ...referenced.edges], diagnostics: referenced.diagnostics }
}
