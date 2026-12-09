// SPDX-License-Identifier: AGPL-3.0-only
import { isRecord } from './model'
import type {
  AnalysisResult,
  ResourceNode,
  ResourceRelationship,
} from './model'

export interface ConfigurationChangeSummary {
  headline: string
  details: string[]
  addedNodeIds: string[]
  removedNodeIds: string[]
  modifiedNodeIds: string[]
  addedEdgeIds: string[]
  removedEdgeIds: string[]
}

type Severity = 'error' | 'warning' | 'info'
type SeverityCounts = Record<Severity, number>

function counted(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`
}

function capitalize(value: string): string {
  return value.length === 0 ? value : `${value[0]!.toUpperCase()}${value.slice(1)}`
}

function resourceName(node: ResourceNode): string {
  return `${node.kind} ${node.namespace ? `${node.namespace}/${node.name}` : node.name}`
}

function resourceDescription(node: ResourceNode): string {
  return node.provenance === 'declared'
    ? resourceName(node)
    : `${node.provenance} ${resourceName(node)}`
}

function severityCounts(analysis: AnalysisResult): SeverityCounts {
  const counts: SeverityCounts = { error: 0, warning: 0, info: 0 }
  for (const diagnostic of analysis.diagnostics) counts[diagnostic.severity] += 1
  return counts
}

function sameSeverityCounts(left: SeverityCounts, right: SeverityCounts): boolean {
  return left.error === right.error && left.warning === right.warning && left.info === right.info
}

function expectedTotals(analysis: AnalysisResult): { pods: number; containers: number } {
  let pods = 0
  let containers = 0
  for (const node of analysis.graph.nodes) {
    if (node.provenance !== 'expected') continue
    const expectedPods = node.kind === 'Pod'
      ? [node]
      : node.kind === 'PodGroup'
        ? node.members ?? []
        : []
    for (const pod of expectedPods) {
      if (pod.kind !== 'Pod' || pod.provenance !== 'expected') continue
      pods += 1
      containers += pod.containers.length
    }
  }
  return { pods, containers }
}

function totalTransition(label: string, previous: number, next: number): string {
  const delta = next - previous
  const action = delta > 0 ? 'added' : 'removed'
  return `${counted(Math.abs(delta), label)} ${action} (total ${previous}→${next}).`
}

function endpointDescription(
  id: string,
  primary: Map<string, ResourceNode>,
  fallback: Map<string, ResourceNode>,
): string {
  const node = primary.get(id) ?? fallback.get(id)
  return node ? resourceDescription(node) : id
}

function relationshipDetail(
  action: 'Added' | 'Removed',
  edge: ResourceRelationship,
  primary: Map<string, ResourceNode>,
  fallback: Map<string, ResourceNode>,
): string {
  const source = endpointDescription(edge.source, primary, fallback)
  const target = endpointDescription(edge.target, primary, fallback)
  return `${action} ${edge.type} relationship: ${source} → ${target}.`
}

function changedPaths(previous: unknown, next: unknown, path: string, output: string[]): void {
  if (Object.is(previous, next)) return
  if (Array.isArray(previous) && Array.isArray(next)) {
    const length = Math.max(previous.length, next.length)
    for (let index = 0; index < length; index += 1) changedPaths(previous[index], next[index], `${path}[${index}]`, output)
    return
  }
  if (isRecord(previous) && isRecord(next)) {
    const keys = new Set([...Object.keys(previous), ...Object.keys(next)])
    for (const key of keys) changedPaths(previous[key], next[key], `${path}.${key}`, output)
    return
  }
  output.push(path)
}

function graphSemantics(node: ResourceNode): Record<string, unknown> {
  return {
    id: node.id,
    resourceId: node.resourceId,
    kind: node.kind,
    name: node.name,
    namespace: node.namespace,
    scope: node.scope,
    category: node.category,
    provenance: node.provenance,
    labels: node.labels,
    replicas: node.replicas,
    containers: node.containers,
    synthetic: node.synthetic,
    nameIsPlaceholder: node.nameIsPlaceholder,
    stale: node.stale,
    memberCount: node.memberCount,
    members: node.members?.map(graphSemantics),
  }
}

function valuesChanged(previous: unknown, next: unknown): boolean {
  const paths: string[] = []
  changedPaths(previous, next, '', paths)
  return paths.length > 0
}

function modifiedNodes(previous: AnalysisResult, next: AnalysisResult): string[] {
  const previousNodes = new Map(previous.graph.nodes.map((node) => [node.id, node]))
  const previousResources = new Map(previous.resources.map((resource) => [resource.id, resource]))
  const nextResources = new Map(next.resources.map((resource) => [resource.id, resource]))
  return next.graph.nodes.flatMap((node) => {
    const oldNode = previousNodes.get(node.id)
    if (!oldNode) return []
    const oldResource = previousResources.get(node.id)
    const resource = nextResources.get(node.id)
    const rawChanged = oldResource && resource ? valuesChanged(oldResource.raw, resource.raw) : false
    return rawChanged || valuesChanged(graphSemantics(oldNode), graphSemantics(node)) ? [node.id] : []
  })
}

function configurationFieldChanges(previous: AnalysisResult, next: AnalysisResult): string[] {
  const previousResources = new Map(previous.resources.map((resource) => [resource.id, resource]))
  const changes: string[] = []
  for (const resource of next.resources) {
    const old = previousResources.get(resource.id)
    if (!old) continue
    const paths: string[] = []
    changedPaths(old.raw, resource.raw, '', paths)
    for (const path of paths) changes.push(`Changed ${resource.kind} ${resource.namespace ? `${resource.namespace}/` : ''}${resource.name}${path} (values omitted).`)
  }
  return changes
}

export function summarizeConfigurationChange(
  previous: AnalysisResult | undefined,
  next: AnalysisResult,
): ConfigurationChangeSummary {
  const nextNodes = new Map(next.graph.nodes.map((node) => [node.id, node]))
  const nextEdges = new Map(next.graph.edges.map((edge) => [edge.id, edge]))
  const nextSeverities = severityCounts(next)

  if (!previous) {
    const declared = next.graph.nodes.filter((node) => node.provenance === 'declared').length
    const expected = next.graph.nodes.filter((node) => node.provenance === 'expected').length
    const details = [
      `${counted(declared, 'declared resource')} and ${counted(expected, 'expected resource')}.`,
      `Validation severity counts: errors ${nextSeverities.error}, warnings ${nextSeverities.warning}, info ${nextSeverities.info}.`,
    ]
    if (!next.valid) details.unshift('Current analysis is invalid.')
    return {
      headline: `Initial analysis: ${counted(next.graph.nodes.length, 'graph node')} and ${counted(next.graph.edges.length, 'relationship')}${next.valid ? '' : '; validation failed'}`,
      details,
      addedNodeIds: next.graph.nodes.map((node) => node.id),
      removedNodeIds: [],
      modifiedNodeIds: [],
      addedEdgeIds: next.graph.edges.map((edge) => edge.id),
      removedEdgeIds: [],
    }
  }

  const previousNodes = new Map(previous.graph.nodes.map((node) => [node.id, node]))
  const previousEdges = new Map(previous.graph.edges.map((edge) => [edge.id, edge]))
  const addedNodes = next.graph.nodes.filter((node) => !previousNodes.has(node.id))
  const removedNodes = previous.graph.nodes.filter((node) => !nextNodes.has(node.id))
  const addedEdges = next.graph.edges.filter((edge) => !previousEdges.has(edge.id))
  const removedEdges = previous.graph.edges.filter((edge) => !nextEdges.has(edge.id))
  const replicaChanges = next.graph.nodes.flatMap((node) => {
    const oldNode = previousNodes.get(node.id)
    return oldNode && oldNode.replicas !== node.replicas ? [{ oldNode, node }] : []
  })
  const previousTotals = expectedTotals(previous)
  const nextTotals = expectedTotals(next)
  const fieldChanges = configurationFieldChanges(previous, next)
  const details: string[] = []

  if (!next.valid) {
    const staleNodes = next.graph.nodes.filter((node) => node.stale).length
    const staleEdges = next.graph.edges.filter((edge) => edge.stale).length
    details.push(
      `Current analysis is invalid; the graph contains ${counted(staleNodes, 'stale resource')} and ${counted(staleEdges, 'stale relationship', 'stale relationships')}.`,
    )
  }

  for (const { oldNode, node } of replicaChanges) {
    const oldReplicas = oldNode.replicas === undefined ? 'not reported' : oldNode.replicas
    const newReplicas = node.replicas === undefined ? 'not reported' : node.replicas
    details.push(`${capitalize(resourceDescription(node))} replicas: ${oldReplicas}→${newReplicas}.`)
  }
  if (previousTotals.pods !== nextTotals.pods) {
    details.push(totalTransition('expected Pod', previousTotals.pods, nextTotals.pods))
  }
  if (previousTotals.containers !== nextTotals.containers) {
    details.push(totalTransition('container instance', previousTotals.containers, nextTotals.containers))
  }
  details.push(...fieldChanges)
  for (const node of addedNodes) details.push(`Added ${resourceDescription(node)}.`)
  for (const node of removedNodes) details.push(`Removed ${resourceDescription(node)}.`)
  for (const edge of addedEdges) {
    details.push(relationshipDetail('Added', edge, nextNodes, previousNodes))
  }
  for (const edge of removedEdges) {
    details.push(relationshipDetail('Removed', edge, previousNodes, nextNodes))
  }

  const previousSeverities = severityCounts(previous)
  if (!sameSeverityCounts(previousSeverities, nextSeverities)) {
    details.push(
      `Validation severity counts (previous→current): errors ${previousSeverities.error}→${nextSeverities.error}, warnings ${previousSeverities.warning}→${nextSeverities.warning}, info ${previousSeverities.info}→${nextSeverities.info}.`,
    )
  }

  const changes: string[] = []
  if (addedNodes.length > 0) changes.push(`${counted(addedNodes.length, 'resource')} added`)
  if (removedNodes.length > 0) changes.push(`${counted(removedNodes.length, 'resource')} removed`)
  if (addedEdges.length > 0) changes.push(`${counted(addedEdges.length, 'relationship')} added`)
  if (removedEdges.length > 0) changes.push(`${counted(removedEdges.length, 'relationship')} removed`)
  if (fieldChanges.length > 0) changes.push(`${counted(fieldChanges.length, 'configuration field')} updated`)

  const headlineReplica = replicaChanges.find(({ node }) => node.provenance === 'declared') ?? replicaChanges[0]
  if (headlineReplica) {
    const { oldNode, node } = headlineReplica
    const oldReplicas = oldNode.replicas === undefined ? 'not reported' : oldNode.replicas
    const newReplicas = node.replicas === undefined ? 'not reported' : node.replicas
    const transition = typeof oldNode.replicas === 'number' && typeof node.replicas === 'number'
      ? `scaled from ${oldReplicas} to ${newReplicas}`
      : `replicas changed from ${oldReplicas} to ${newReplicas}`
    changes.unshift(`${capitalize(resourceDescription(node))} ${transition}`)
  }

  const totalsChanged = previousTotals.pods !== nextTotals.pods || previousTotals.containers !== nextTotals.containers
  const changeHeadline = changes.length > 0
    ? capitalize(changes.join('; '))
    : totalsChanged
      ? 'Expected workload totals changed'
      : 'No graph semantics changed'
  const headline = `${changeHeadline}${next.valid ? '' : '; validation failed'}`

  return {
    headline,
    details,
    addedNodeIds: addedNodes.map((node) => node.id),
    removedNodeIds: removedNodes.map((node) => node.id),
    modifiedNodeIds: modifiedNodes(previous, next),
    addedEdgeIds: addedEdges.map((edge) => edge.id),
    removedEdgeIds: removedEdges.map((edge) => edge.id),
  }
}
