// SPDX-License-Identifier: AGPL-3.0-only
import { getKindModule } from './registry'
import { apiGroup, displayName, isEmptyLabelSelector, isRecord, resourceId, stringRecord } from './model'
import { formatLabels, matchesLabelSelector, relationship } from './relationships'
import { podGroupsByNamespace } from './podGroups'
import type { Diagnostic, LabelSelector, NormalizedResource, ResourceNode, ResourceRelationship } from './model'
import type { ResourceReference } from './kinds/shared'

/** Workloads whose Pod template labels show which Pods a selector means, even when none are drawn. */
const TEMPLATE_WORKLOADS = new Set(['apps/Deployment', 'apps/StatefulSet', 'apps/DaemonSet', 'apps/ReplicaSet', 'batch/Job', 'batch/CronJob'])

function podTemplate(workload: NormalizedResource): unknown {
  if (workload.kind !== 'CronJob') return workload.spec.template
  const jobTemplate = workload.spec.jobTemplate
  return isRecord(jobTemplate) && isRecord(jobTemplate.spec) ? jobTemplate.spec.template : undefined
}

function templateLabels(workload: NormalizedResource): Record<string, string> {
  const template = podTemplate(workload)
  const metadata = isRecord(template) && isRecord(template.metadata) ? template.metadata : {}
  return stringRecord(metadata.labels)
}

/** True when a selector that matches no drawn Pod is still valid, because the Pods it means are expected elsewhere. */
function selectsExpectedPods(selector: LabelSelector, namespace: string, resources: NormalizedResource[]): boolean {
  // An empty selector means every Pod in the namespace, so it is always valid.
  if (isEmptyLabelSelector(selector)) return true
  return resources.some((workload) =>
    workload.namespace === namespace &&
    TEMPLATE_WORKLOADS.has(`${apiGroup(workload.apiVersion)}/${workload.kind}`) &&
    matchesLabelSelector(selector, templateLabels(workload)),
  )
}

function hasReferenceGrant(source: NormalizedResource, reference: ResourceReference, resources: NormalizedResource[]): boolean {
  return resources.some((grant) => {
    if (grant.kind !== 'ReferenceGrant' || grant.namespace !== reference.target.namespace) return false
    const from = Array.isArray(grant.spec.from) ? grant.spec.from : []
    const to = Array.isArray(grant.spec.to) ? grant.spec.to : []
    const sourceMatches = from.some((entry) =>
      entry.group === apiGroup(source.apiVersion) && entry.kind === source.kind && entry.namespace === source.namespace)
    const targetMatches = to.some((entry) =>
      entry.group === apiGroup(reference.target.apiVersion) && entry.kind === reference.target.kind &&
      (entry.name === undefined || entry.name === reference.target.name))
    return sourceMatches && targetMatches
  })
}

function unresolved(
  source: NormalizedResource,
  reference: ResourceReference,
  reason?: string,
): { node: ResourceNode; edge: ResourceRelationship; diagnostic: Diagnostic } {
  const selectorText = reference.selector ? formatLabels(reference.selector.matchLabels ?? {}) : ''
  const targetName = reference.target.name || selectorText
  const targetId = `${resourceId(reference.target.apiVersion, reference.target.kind, reference.target.namespace, targetName)}/unresolved-${source.id}`
  return {
    diagnostic: {
      id: `unresolved-${source.id}-${reference.path}`,
      severity: 'warning',
      message: `not found in this project: ${reason ?? `${reference.target.kind} "${targetName}"`} (${reference.path}).`,
      ...source.source,
      resourceId: source.id,
    },
    node: {
      id: targetId,
      kind: 'UnresolvedReference',
      name: `${targetName} — not found in this project`,
      namespace: reference.target.namespace,
      scope: reference.target.namespace ? 'namespaced' : 'cluster',
      category: 'unknown',
      provenance: 'declared',
      source: { ...source.source },
      labels: {},
      containers: [],
      synthetic: true,
      missing: { kind: reference.target.kind, name: targetName },
    },
    edge: relationship(
      source.id,
      targetId,
      'unresolved',
      'not found in this project',
      reason ?? `${source.kind} "${displayName(source)}" has an unresolved ${reference.target.kind} reference at ${reference.path}.`,
    ),
  }
}

export function resolveResourceReferences(
  resources: NormalizedResource[],
  existingNodes: ResourceNode[],
  initialDiagnostics: Diagnostic[],
): { nodes: ResourceNode[]; edges: ResourceRelationship[]; diagnostics: Diagnostic[] } {
  const nodes = [...existingNodes]
  const edgesById = new Map<string, ResourceRelationship>()
  const diagnostics = [...initialDiagnostics]
  // One resource can name another in several places. That is still one relationship, and one problem.
  const addEdge = (edge: ResourceRelationship) => {
    if (!edgesById.has(edge.id)) edgesById.set(edge.id, edge)
  }
  const addUnresolved = (source: NormalizedResource, reference: ResourceReference, reason?: string) => {
    const { node, edge, diagnostic } = unresolved(source, reference, reason)
    if (edgesById.has(edge.id)) return
    nodesById.set(node.id, node)
    addEdge(edge)
    diagnostics.push(diagnostic)
  }
  const nodesById = new Map(nodes.map((node) => [node.id, node]))
  const resourcesById = new Map(resources.map((resource) => [resource.id, resource]))
  const podsByNamespace = podGroupsByNamespace(nodes.filter((node) => node.kind === 'Pod' || node.kind === 'PodGroup'))

  for (const source of resources) {
    const module = getKindModule(source.apiVersion, source.kind)
    if (!module) continue
    for (const reference of module.references(source, resources)) {
      if (reference.requiresGrant && reference.target.namespace !== source.namespace &&
        !hasReferenceGrant(source, reference, resources)) {
        if (!reference.optional) addUnresolved(source, reference, 'ReferenceGrant not found in this project')
        continue
      }

      // A selector with no name searches Pods; a named one is a link to that object.
      if (reference.type === 'selector' && reference.target.name === '') {
        const selector = reference.selector ?? {}
        const matches = (podsByNamespace.get(reference.target.namespace) ?? []).filter((node) => matchesLabelSelector(selector, node.labels))
        if (matches.length === 0) {
          if (!reference.optional && !selectsExpectedPods(selector, reference.target.namespace, resources)) addUnresolved(source, reference)
          continue
        }
        for (const match of matches) {
          const labels = formatLabels(reference.selector?.matchLabels ?? {})
          const selected = match.kind === 'PodGroup'
            ? 'an expandable group of expected Pods'
            : `Pod "${displayName(match)}"`
          addEdge(relationship(
            source.id,
            match.id,
            'selector',
            reference.label ?? `selects ${labels}`,
            `${source.kind} "${displayName(source)}" selects ${selected} using ${labels} in the same namespace.`,
            reference.selector?.matchLabels,
          ))
        }
        continue
      }

      const targetId = resourceId(reference.target.apiVersion, reference.target.kind, reference.target.namespace, reference.target.name)
      const target = resourcesById.get(targetId) ?? nodesById.get(targetId)
      if (!target) {
        if (!reference.optional) addUnresolved(source, reference)
        continue
      }
      addEdge(relationship(
        source.id,
        targetId,
        reference.type ?? 'explicit',
        reference.label ?? `references ${reference.target.kind}`,
        reference.explanation ?? `${source.kind} "${displayName(source)}" references ${reference.target.kind} "${reference.target.name}" at ${reference.path}.`,
      ))
    }
  }

  return { nodes: [...nodesById.values()], edges: [...edgesById.values()], diagnostics }
}
