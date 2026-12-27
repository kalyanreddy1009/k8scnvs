// SPDX-License-Identifier: AGPL-3.0-only
import { isRecord, resourceScope } from '../core/model'
import { redactResource } from '../core/redaction'
import type { AnalysisResult, ConfigurationChangeSummary, ResourceNode } from '../core'
import type { ObservedResource } from '../cluster/types'
import { buildObservedGraph } from './observedGraph'
import type { RenderComparison, RenderNodeStatus } from '../rendering/compare'

export type DriftStatus = 'matching' | 'modified' | 'desired-only' | 'observed-only' | 'stale' | 'unknown'
export type DriftNodeStatus = RenderNodeStatus | 'stale' | 'unknown'
export const DRIFT_STALE_AFTER_MS = 60_000

export interface DriftEntry {
  id: string
  status: DriftStatus
  desired?: ResourceNode
  observed?: ResourceNode
  changedPaths: string[]
  unknownPaths: string[]
}

export interface DriftResult extends Omit<RenderComparison, 'nodes'> {
  entries: DriftEntry[]
  nodes: Array<{ resource: ResourceNode; status: DriftNodeStatus }>
}

const IGNORED_PATHS = new Set([
  'apiVersion',
  'kind',
  'status',
  'metadata.uid',
  'metadata.resourceVersion',
  'metadata.generation',
  'metadata.creationTimestamp',
  'metadata.managedFields',
  'metadata.ownerReferences',
  'metadata.selfLink',
  'metadata.annotations.kubectl.kubernetes.io/last-applied-configuration',
])

const REPLICA_DEFAULT_GROUPS = new Map([
  ['Deployment', 'apps'],
  ['ReplicaSet', 'apps'],
  ['ReplicationController', 'core'],
  ['StatefulSet', 'apps'],
])

function apiGroup(apiVersion: string): string {
  return apiVersion.includes('/') ? apiVersion.split('/')[0] : 'core'
}

function identityKey(apiVersion: string, kind: string, namespace: string, name: string): string {
  const group = apiGroup(apiVersion)
  const effectiveNamespace = namespace || (resourceScope(apiVersion, kind) === 'namespaced' ? 'default' : '')
  return `${group}/${kind}/${effectiveNamespace || '<cluster>'}/${name}`
}

function cloneForComparison(resource: ObservedResource | { raw: Record<string, unknown>; apiVersion: string; kind: string }): Record<string, unknown> {
  const redacted = redactResource(resource.raw)
  const metadata = isRecord(redacted.metadata) ? redacted.metadata : {}
  if (resourceScope(resource.apiVersion, resource.kind) === 'namespaced' && typeof metadata.namespace !== 'string') {
    metadata.namespace = 'default'
  }
  redacted.metadata = metadata
  // A hidden entry looks the same on both sides and would count as matching. Only field names leave the comparison.
  if (resource.kind === 'ConfigMap' && resource.raw.data !== undefined) redacted.data = resource.raw.data
  return redacted
}

function isDefault(group: string, kind: string, path: string, desired: unknown, observed: unknown): boolean {
  if (desired !== undefined) return false
  if (path === 'spec.replicas') return REPLICA_DEFAULT_GROUPS.get(kind) === group && observed === 1
  if (group !== 'core' || kind !== 'Service') return false
  if (path === 'spec.type') return observed === 'ClusterIP'
  if (path === 'spec.sessionAffinity') return observed === 'None'
  return false
}

interface NamedContainer {
  name: string
  index: number
  value: Record<string, unknown>
}

function namedContainers(values: unknown[]): NamedContainer[] | null {
  const entries: NamedContainer[] = []
  const names = new Set<string>()
  for (const [index, value] of values.entries()) {
    if (!isRecord(value) || typeof value.name !== 'string' || value.name === '' || names.has(value.name)) return null
    names.add(value.name)
    entries.push({ name: value.name, index, value })
  }
  return entries
}

function isContainerArray(path: string): boolean {
  return /(^|\.)(containers|initContainers)$/.test(path)
}

function collectPathEvidence(
  group: string,
  kind: string,
  desired: unknown,
  observed: unknown,
  path: string,
  changedPaths: string[],
  unknownPaths: string[],
): void {
  if (Object.is(desired, observed) || IGNORED_PATHS.has(path) || isDefault(group, kind, path, desired, observed)) return
  if (Array.isArray(desired) && Array.isArray(observed)) {
    if (isContainerArray(path)) {
      const desiredContainers = namedContainers(desired)
      const observedContainers = namedContainers(observed)
      if (desiredContainers && observedContainers) {
        const observedByName = new Map(observedContainers.map((container) => [container.name, container]))
        const desiredNames = new Set(desiredContainers.map((container) => container.name))
        const sharedObservedNames = observedContainers.filter((container) => desiredNames.has(container.name)).map((container) => container.name)
        let sharedIndex = 0
        for (const container of desiredContainers) {
          const observedContainer = observedByName.get(container.name)
          if (observedContainer) {
            if (path.endsWith('initContainers') && sharedObservedNames[sharedIndex] !== container.name) {
              changedPaths.push(`${path}[${container.index}].name`)
            }
            sharedIndex += 1
          }
          collectPathEvidence(group, kind, container.value, observedContainer?.value, `${path}[${container.index}]`, changedPaths, unknownPaths)
        }
        for (const container of observedContainers) {
          if (!desiredNames.has(container.name)) {
            collectPathEvidence(group, kind, undefined, container.value, `${path}[${container.index}]`, changedPaths, unknownPaths)
          }
        }
        return
      }
    }
    const length = Math.max(desired.length, observed.length)
    for (let index = 0; index < length; index += 1) {
      collectPathEvidence(group, kind, desired[index], observed[index], `${path}[${index}]`, changedPaths, unknownPaths)
    }
    return
  }
  if (isRecord(desired) && isRecord(observed)) {
    const keys = new Set([...Object.keys(desired), ...Object.keys(observed)])
    for (const key of keys) {
      collectPathEvidence(group, kind, desired[key], observed[key], path ? `${path}.${key}` : key, changedPaths, unknownPaths)
    }
    return
  }
  if (desired === undefined && observed !== undefined) {
    if (isRecord(observed) && Object.keys(observed).length > 0) {
      for (const key of Object.keys(observed)) {
        collectPathEvidence(group, kind, undefined, observed[key], path ? `${path}.${key}` : key, changedPaths, unknownPaths)
      }
    } else if (Array.isArray(observed) && observed.length > 0) {
      for (let index = 0; index < observed.length; index += 1) {
        collectPathEvidence(group, kind, undefined, observed[index], `${path}[${index}]`, changedPaths, unknownPaths)
      }
    } else {
      unknownPaths.push(path)
    }
    return
  }
  if (observed === undefined && isRecord(desired) && Object.keys(desired).length > 0) {
    for (const key of Object.keys(desired)) {
      collectPathEvidence(group, kind, desired[key], undefined, path ? `${path}.${key}` : key, changedPaths, unknownPaths)
    }
    return
  }
  if (observed === undefined && Array.isArray(desired) && desired.length > 0) {
    for (let index = 0; index < desired.length; index += 1) {
      collectPathEvidence(group, kind, desired[index], undefined, `${path}[${index}]`, changedPaths, unknownPaths)
    }
    return
  }
  changedPaths.push(path)
}

function summaryFor(entries: DriftEntry[], nodes: DriftResult['nodes'], edges: RenderComparison['edges']): ConfigurationChangeSummary {
  const modified = entries.filter((entry) => entry.status === 'modified').length
  const desiredOnly = entries.filter((entry) => entry.status === 'desired-only').length
  const observedOnly = entries.filter((entry) => entry.status === 'observed-only').length
  const stale = entries.filter((entry) => entry.status === 'stale').length
  const unknown = entries.filter((entry) => entry.status === 'unknown').length
  const matching = entries.filter((entry) => entry.status === 'matching').length
  const details = entries.flatMap((entry) => [
    ...entry.changedPaths.map((path) => `${entry.id}: ${path} changed (values omitted).`),
    ...entry.unknownPaths.map((path) => `${entry.id}: ${path} is observed-only and unexplained (values omitted).`),
  ])
  return {
    headline: `${modified} modified, ${desiredOnly} desired-only, ${observedOnly} observed-only, ${stale} stale, ${unknown} unknown, ${matching} matching`,
    details,
    addedNodeIds: nodes.filter((node) => node.status === 'added').map((node) => node.resource.id),
    removedNodeIds: nodes.filter((node) => node.status === 'removed').map((node) => node.resource.id),
    modifiedNodeIds: nodes.filter((node) => node.status === 'modified').map((node) => node.resource.id),
    addedEdgeIds: edges.filter((edge) => edge.status === 'added').map((edge) => edge.relationship.id),
    removedEdgeIds: edges.filter((edge) => edge.status === 'removed').map((edge) => edge.relationship.id),
  }
}

function nodeStatus(status: DriftStatus): DriftNodeStatus {
  if (status === 'matching') return 'unchanged'
  if (status === 'desired-only') return 'removed'
  if (status === 'observed-only') return 'added'
  return status
}

export function buildDriftComparison(desired: AnalysisResult, observedResources: ObservedResource[], options: { now: string; staleAfterMs?: number }): DriftResult {
  const desiredByIdentity = new Map(desired.resources.map((resource) => [
    identityKey(resource.apiVersion, resource.kind, resource.namespace, resource.name), resource,
  ]))
  const observedGraph = buildObservedGraph(observedResources)
  const observedByIdentity = new Map(observedResources.map((resource) => [
    identityKey(resource.apiVersion, resource.kind, resource.namespace, resource.name), resource,
  ]))
  const observedNodes = new Map(observedGraph.nodes.map((node) => [node.id, node]))
  const desiredNodes = new Map(desired.graph.nodes.map((node) => [node.id, node]))
  const ids = new Set([...desiredByIdentity.keys(), ...observedByIdentity.keys()])
  const staleAfterMs = options.staleAfterMs ?? DRIFT_STALE_AFTER_MS
  const nowMs = Date.parse(options.now)
  const entries: DriftEntry[] = []

  for (const id of ids) {
    const desiredResource = desiredByIdentity.get(id)
    const observedResource = observedByIdentity.get(id)
    const desiredNode = desiredResource ? desiredNodes.get(desiredResource.id) : undefined
    const observedNode = observedResource ? observedNodes.get(observedResource.id) : undefined
    const observedMs = observedResource ? Date.parse(observedResource.observedAt) : Number.NaN
    const stale = Number.isFinite(nowMs) && Number.isFinite(observedMs) && nowMs - observedMs > staleAfterMs
    if (!desiredResource && observedResource) {
      entries.push({ id, status: stale ? 'stale' : 'observed-only', observed: observedNode, changedPaths: [], unknownPaths: [] })
      continue
    }
    if (desiredResource && !observedResource) {
      entries.push({ id, status: 'desired-only', desired: desiredNode, changedPaths: [], unknownPaths: [] })
      continue
    }
    if (!desiredResource || !observedResource) {
      entries.push({ id, status: 'unknown', desired: desiredNode, observed: observedNode, changedPaths: [], unknownPaths: [] })
      continue
    }
    const before = cloneForComparison(desiredResource)
    const after = cloneForComparison(observedResource)
    const changedPaths: string[] = []
    const unknownPaths: string[] = []
    collectPathEvidence(apiGroup(desiredResource.apiVersion), desiredResource.kind, before, after, '', changedPaths, unknownPaths)
    changedPaths.sort()
    unknownPaths.sort()
    const status: DriftStatus = stale ? 'stale' : changedPaths.length > 0 ? 'modified' : unknownPaths.length > 0 ? 'unknown' : 'matching'
    entries.push({ id, status, desired: desiredNode, observed: observedNode, changedPaths, unknownPaths })
  }
  entries.sort((left, right) => left.id.localeCompare(right.id))

  const nodes: DriftResult['nodes'] = []
  for (const entry of entries) {
    const resource = entry.observed ?? entry.desired
    if (!resource) continue
    nodes.push({ resource, status: nodeStatus(entry.status) })
  }
  const desiredEdges = new Map(desired.graph.edges.map((edge) => [edge.id, edge]))
  const observedEdges = new Map(observedGraph.edges.map((edge) => [edge.id, edge]))
  const edges: RenderComparison['edges'] = []
  for (const [id, relationship] of observedEdges) edges.push({ relationship, status: desiredEdges.has(id) ? 'unchanged' : 'added' })
  for (const [id, relationship] of desiredEdges) {
    if (!observedEdges.has(id)) edges.push({ relationship, status: 'removed' })
  }

  return { entries, summary: summaryFor(entries, nodes, edges), nodes, edges }
}
