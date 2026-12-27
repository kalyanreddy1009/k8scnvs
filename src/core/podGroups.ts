// SPDX-License-Identifier: AGPL-3.0-only
import { deploymentReplicas } from './parser'
import { jobCompletions, replicaCount } from './kinds/expansion'
import { MAX_EXPECTED_PODS } from './limits'
import { apiGroup, displayName } from './model'
import { relationship } from './relationships'
import type { Diagnostic, NormalizedResource, ResourceNode, ResourceRelationship } from './model'

/** Up to this many expected Pods in the project, a workload with more than 10 Pods is grouped. */
const SMALL_PROJECT_POD_LIMIT = 150
const SMALL_PROJECT_GROUP_THRESHOLD = 10
const LARGE_PROJECT_GROUP_THRESHOLD = 1

export interface ExpansionParts {
  nodes: ResourceNode[]
  edges: ResourceRelationship[]
}

/** A workload with more expected Pods than this becomes one PodGroup. */
export function podGroupThreshold(totalExpectedPods: number): number {
  return totalExpectedPods <= SMALL_PROJECT_POD_LIMIT ? SMALL_PROJECT_GROUP_THRESHOLD : LARGE_PROJECT_GROUP_THRESHOLD
}

/** The Pods a workload declares, before any cap. Reads the same fields as the expansions. */
export function declaredPodCount(resource: NormalizedResource): number {
  const diagnostics: Diagnostic[] = []
  const key = `${apiGroup(resource.apiVersion)}/${resource.kind}`
  const count = key === 'apps/Deployment' ? deploymentReplicas(resource, diagnostics)
    : key === 'apps/ReplicaSet' || key === 'apps/StatefulSet' ? replicaCount(resource, diagnostics)
      : key === 'batch/Job' ? jobCompletions(resource)
        : undefined
  return count ?? 0
}

/** Expected Pods across the project, each workload capped at MAX_EXPECTED_PODS. */
export function expectedPodTotal(resources: NormalizedResource[]): number {
  return resources.reduce((total, resource) => total + Math.min(declaredPodCount(resource), MAX_EXPECTED_PODS), 0)
}

/** The one PodGroup that stands for a workload's expected Pods. Members keep their ids. */
export function buildPodGroup(workload: NormalizedResource, members: ResourceNode[]): ResourceNode {
  return {
    id: `${workload.id}/expected-pod-group`,
    resourceId: workload.id,
    kind: 'PodGroup',
    name: `${workload.name} · ${members.length} expected Pods`,
    namespace: workload.namespace,
    scope: workload.scope,
    category: 'workload',
    provenance: 'expected',
    source: { ...workload.source },
    labels: { ...(members[0]?.labels ?? {}) },
    replicas: members.length,
    memberCount: members.length,
    members,
    containers: [],
    synthetic: true,
  }
}

/** The inferred link from a controller to its PodGroup, labelled with the Pod count. */
export function podGroupEdge(sourceId: string, group: ResourceNode, explanation: string): ResourceRelationship {
  return relationship(sourceId, group.id, 'inferred', `expects ${group.memberCount ?? 0} Pods`, explanation)
}

export function podGroupsByNamespace(nodes: ResourceNode[]): Map<string, ResourceNode[]> {
  const byNamespace = new Map<string, ResourceNode[]>()
  for (const node of nodes) {
    const list = byNamespace.get(node.namespace)
    if (list) list.push(node)
    else byNamespace.set(node.namespace, [node])
  }
  return byNamespace
}

/** Moves links that started at a member onto the group, one per target. */
function regroupEdges(group: ResourceNode, memberIds: Set<string>, edges: ResourceRelationship[]): ResourceRelationship[] {
  const seen = new Set<string>()
  const regrouped: ResourceRelationship[] = []
  for (const edge of edges) {
    if (memberIds.has(edge.source)) {
      const key = `${edge.target}#${edge.type}`
      if (seen.has(key)) continue
      seen.add(key)
      regrouped.push(relationship(group.id, edge.target, edge.type, edge.label, edge.explanation))
    } else if (!memberIds.has(edge.target)) {
      regrouped.push(edge)
    }
  }
  return regrouped
}

/**
 * Replaces a workload's expected Pods with one PodGroup when they outnumber the threshold.
 * The controller's links to the Pods become one link to the group.
 */
export function collapseExpectedPods(workload: NormalizedResource, parts: ExpansionParts, threshold: number): ExpansionParts {
  const members = parts.nodes.filter((node) =>
    node.kind === 'Pod' && node.provenance === 'expected' && node.resourceId === workload.id)
  if (members.length === 0 || members.length <= threshold) return parts

  const memberIds = new Set(members.map((member) => member.id))
  const group = buildPodGroup(workload, members)
  const explanation = `Expected controller behaviour: ${workload.kind} "${displayName(workload)}" maintains this expandable group of ${members.length} expected Pods; they are not observed objects.`
  const others = parts.nodes.filter((node) => !memberIds.has(node.id))
  return {
    nodes: [group, ...others],
    edges: [podGroupEdge(workload.id, group, explanation), ...regroupEdges(group, memberIds, parts.edges)],
  }
}
