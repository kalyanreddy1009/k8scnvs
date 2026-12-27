// SPDX-License-Identifier: AGPL-3.0-only
import { deploymentTemplate, displayName, isRecord } from '../model'
import { matchesLabels, relationship } from '../relationships'
import { redactResource } from '../redaction'
import { eligibleNodes } from './scheduling'
import { MAX_EXPECTED_PODS } from '../limits'
import type { Diagnostic, NormalizedResource, ResourceNode } from '../model'
import type { ResourceExpansion } from './shared'

export function replicaCount(resource: NormalizedResource, diagnostics: Diagnostic[]): number | undefined {
  const value = resource.spec.replicas
  if (value === null || value === undefined) return 1
  if (typeof value !== 'number' || !Number.isInteger(value) || !Number.isFinite(value) || value < 0) {
    diagnostics.push({
      id: `replicas-${resource.id}`,
      severity: 'error',
      message: `${resource.kind} "${displayName(resource)}" spec.replicas must be a nonnegative finite integer.`,
      ...resource.source,
      resourceId: resource.id,
    })
    return undefined
  }
  return value
}

function expectedPod(resource: NormalizedResource, id: string, name: string): ResourceNode {
  const template = deploymentTemplate(resource)
  return {
    id,
    resourceId: resource.id,
    kind: 'Pod',
    name,
    namespace: resource.namespace,
    scope: resource.scope,
    category: 'workload',
    provenance: 'expected',
    source: { ...resource.source },
    labels: { ...template.labels },
    containers: template.containers.map((container) => ({
      ...container,
      ports: container.ports.map((port) => ({ ...port })),
    })),
    synthetic: true,
  }
}

/** The warning that says fewer expected Pods are drawn than the workload declares. */
function truncationDiagnostic(resource: NormalizedResource, expectation: string, rendered: number): Diagnostic {
  return {
    id: `pod-truncation-${resource.id}`,
    severity: 'warning',
    message: `${resource.kind} "${displayName(resource)}" ${expectation}; rendering ${rendered} expected Pods.`,
    ...resource.source,
    resourceId: resource.id,
  }
}

export function podExpansion(resource: NormalizedResource, count: number, remainingBudget = Number.POSITIVE_INFINITY): ResourceExpansion {
  const diagnostics: Diagnostic[] = []
  const rendered = Math.min(count, MAX_EXPECTED_PODS, Math.max(0, remainingBudget))
  if (count > rendered) diagnostics.push(truncationDiagnostic(resource, `declares ${count} replicas`, rendered))
  const nodes = Array.from({ length: rendered }, (_, index) =>
    expectedPod(resource, `${resource.id}/expected-pod-${index + 1}`, `${resource.name} · expected Pod ${index + 1}`))
  return {
    nodes,
    edges: nodes.map((pod) => relationship(
      resource.id,
      pod.id,
      'inferred',
      'expects Pod',
      `Expected controller behaviour: ${resource.kind} "${displayName(resource)}" maintains this Pod; it is not observed.`,
    )),
    replicas: count,
    diagnostics,
  }
}

export function replicaExpansion(resource: NormalizedResource): ResourceExpansion {
  const diagnostics: Diagnostic[] = []
  const count = replicaCount(resource, diagnostics)
  if (count === undefined) return { nodes: [], edges: [], diagnostics }
  const result = podExpansion(resource, count)
  result.diagnostics = [...diagnostics, ...(result.diagnostics ?? [])]
  return result
}

export function statefulSetExpansion(resource: NormalizedResource, count: number, remainingBudget = Number.POSITIVE_INFINITY): ResourceExpansion {
  const budget = Math.max(0, remainingBudget)
  const base = podExpansion(resource, count, budget)
  base.replicas = count
  const ordinalIds = new Map<string, string>()
  base.nodes.forEach((pod, ordinal) => {
    ordinalIds.set(pod.id, `${resource.id}/ordinal-${ordinal}`)
    pod.id = `${resource.id}/ordinal-${ordinal}`
    pod.name = `${resource.name}-${ordinal}`
  })
  for (const edge of base.edges) {
    edge.source = ordinalIds.get(edge.source) ?? edge.source
    edge.target = ordinalIds.get(edge.target) ?? edge.target
    edge.id = `${edge.source}=>${edge.target}#${edge.type}`
  }
  const claims = (isRecord(resource.spec.volumeClaimTemplates) ? [] : Array.isArray(resource.spec.volumeClaimTemplates) ? resource.spec.volumeClaimTemplates : [])
    .filter((claim) => isRecord(claim) && isRecord(claim.metadata) && typeof claim.metadata.name === 'string')
  base.truncated = Math.min(count, MAX_EXPECTED_PODS) * (1 + claims.length) > budget
  const podCount = base.nodes.length
  for (let podIndex = 0; podIndex < podCount && base.nodes.length < budget; podIndex += 1) {
    const pod = base.nodes[podIndex]!
    for (const claim of claims) {
      if (base.nodes.length >= budget) break
      const claimName = `${claim.metadata.name}-${resource.name}-${podIndex}`
      const pvc: ResourceNode = {
        id: `${resource.id}/claim-${claim.metadata.name}-${podIndex}`,
        resourceId: resource.id,
        kind: 'PersistentVolumeClaim',
        name: claimName,
        namespace: resource.namespace,
        scope: 'namespaced',
        category: 'storage',
        provenance: 'expected',
        source: { ...resource.source },
        labels: {},
        containers: [],
        raw: redactResource(claim),
        synthetic: true,
      }
      base.nodes.push(pvc)
      base.edges.push(relationship(
        pod.id,
        pvc.id,
        'inferred',
        'uses volumeClaimTemplate',
        `Expected StatefulSet volumeClaimTemplate: Pod ordinal ${podIndex} uses claim "${claimName}"; this is not an observed binding.`,
      ))
    }
  }
  return base
}

export function statefulSetReplicaExpansion(resource: NormalizedResource, _allResources?: NormalizedResource[], remainingBudget?: number): ResourceExpansion {
  const diagnostics: Diagnostic[] = []
  const count = replicaCount(resource, diagnostics)
  if (count === undefined) return { nodes: [], edges: [], diagnostics }
  const result = statefulSetExpansion(resource, count, remainingBudget)
  result.diagnostics = [...diagnostics, ...(result.diagnostics ?? [])]
  return result
}

/** A DaemonSet this selector would reach, when no Node is declared to expect its Pods on. */
export function daemonSetAwaitingNodes(selector: Record<string, string>, namespace: string, resources: NormalizedResource[]): NormalizedResource | undefined {
  if (resources.some((resource) => resource.kind === 'Node')) return undefined
  return resources.find((resource) => resource.kind === 'DaemonSet' && resource.namespace === namespace &&
    matchesLabels(selector, deploymentTemplate(resource).labels))
}

export function daemonSetExpansion(resource: NormalizedResource, allResources: NormalizedResource[] = [resource]): ResourceExpansion {
  const diagnostics: Diagnostic[] = []
  const template = isRecord(resource.spec.template) ? resource.spec.template : undefined
  const schedulingResource = template && isRecord(template.spec)
    ? { ...resource, kind: 'Pod', spec: template.spec }
    : resource
  const nodes = eligibleNodes(schedulingResource, allResources)
  if (nodes.length === 0) {
    diagnostics.push({
      id: `daemonset-no-eligible-nodes-${resource.id}`,
      severity: 'info',
      message: `DaemonSet "${displayName(resource)}" has no declared eligible Nodes; expected Pod count is not inferred.`,
      ...resource.source,
      resourceId: resource.id,
    })
  }
  const rendered = Math.min(nodes.length, MAX_EXPECTED_PODS)
  if (nodes.length > rendered) diagnostics.push(truncationDiagnostic(resource, `is expected on ${nodes.length} declared Nodes`, rendered))
  const pods = nodes.slice(0, rendered).map((node) =>
    expectedPod(resource, `${resource.id}/expected-pod-${node.name}`, `${resource.name} · ${node.name} · expected Pod`))
  return {
    nodes: pods,
    edges: pods.map((pod) => relationship(
      resource.id,
      pod.id,
      'inferred',
      'expects Pod on Node',
      `Expected DaemonSet placement on declared Node "${pod.name.split(' · ')[1]}" after node labels, affinity, taints, and tolerations; this is not observed scheduling.`,
    )),
    replicas: nodes.length,
    diagnostics,
  }
}

/** Pods a Job declares: 0 when suspended, `completions` otherwise. Undefined when `completions` is invalid. */
export function jobCompletions(resource: NormalizedResource): number | undefined {
  if (resource.spec.suspend === true) return 0
  const completions = resource.spec.completions ?? 1
  return typeof completions === 'number' && Number.isInteger(completions) && completions >= 0 ? completions : undefined
}

export function jobExpansion(resource: NormalizedResource): ResourceExpansion {
  if (resource.spec.suspend === true) return { nodes: [], edges: [], replicas: 0 }
  const completions = jobCompletions(resource)
  if (completions === undefined) {
    return {
      nodes: [], edges: [], replicas: 0,
      diagnostics: [{
        id: `job-completions-${resource.id}`,
        severity: 'error',
        message: `Job "${displayName(resource)}" spec.completions must be a nonnegative integer.`,
        ...resource.source,
        resourceId: resource.id,
      }],
    }
  }
  return podExpansion(resource, completions)
}
