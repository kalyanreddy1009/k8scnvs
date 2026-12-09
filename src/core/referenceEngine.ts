// SPDX-License-Identifier: AGPL-3.0-only
import { getKindModule } from './registry'
import { apiGroup, displayName, resourceId } from './model'
import { formatLabels, matchesLabelSelector, relationship } from './relationships'
import type { Diagnostic, NormalizedResource, ResourceNode, ResourceRelationship } from './model'
import type { ResourceReference } from './kinds/shared'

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
  diagnostics: Diagnostic[],
  reason?: string,
): { node: ResourceNode; edge: ResourceRelationship } {
  const selectorText = reference.selector ? formatLabels(reference.selector.matchLabels ?? {}) : ''
  const targetName = reference.target.name || selectorText
  const targetId = `${resourceId(reference.target.apiVersion, reference.target.kind, reference.target.namespace, targetName)}/unresolved-${source.id}`
  diagnostics.push({
    id: `unresolved-${source.id}-${reference.path}`,
    severity: 'warning',
    message: `not found in this project: ${reason ?? `${reference.target.kind} "${targetName}"`} (${reference.path}).`,
    ...source.source,
    resourceId: source.id,
  })
  return {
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
  const edges: ResourceRelationship[] = []
  const diagnostics = [...initialDiagnostics]
  const nodesById = new Map(nodes.map((node) => [node.id, node]))
  const resourcesById = new Map(resources.map((resource) => [resource.id, resource]))

  for (const source of resources) {
    const module = getKindModule(source.apiVersion, source.kind)
    if (!module) continue
    for (const reference of module.references(source, resources)) {
      if (reference.requiresGrant && reference.target.namespace !== source.namespace &&
        !hasReferenceGrant(source, reference, resources)) {
        if (!reference.optional) {
          const result = unresolved(source, reference, diagnostics, 'ReferenceGrant not found in this project')
          nodesById.set(result.node.id, result.node)
          edges.push(result.edge)
        }
        continue
      }

      if (reference.type === 'selector') {
        const matches = nodes.filter((node) => node.kind === 'Pod' && node.namespace === reference.target.namespace &&
          matchesLabelSelector(reference.selector ?? {}, node.labels))
        if (matches.length === 0) {
          if (!reference.optional) {
            const result = unresolved(source, reference, diagnostics)
            nodesById.set(result.node.id, result.node)
            edges.push(result.edge)
          }
          continue
        }
        for (const match of matches) {
          const labels = formatLabels(reference.selector?.matchLabels ?? {})
          edges.push(relationship(
            source.id,
            match.id,
            'selector',
            reference.label ?? `selects ${labels}`,
            `${source.kind} "${displayName(source)}" selects Pod "${displayName(match)}" using ${labels} in the same namespace.`,
            reference.selector?.matchLabels,
          ))
        }
        continue
      }

      const targetId = resourceId(reference.target.apiVersion, reference.target.kind, reference.target.namespace, reference.target.name)
      const target = resourcesById.get(targetId) ?? nodesById.get(targetId)
      if (!target) {
        if (!reference.optional) {
          const result = unresolved(source, reference, diagnostics)
          nodesById.set(result.node.id, result.node)
          edges.push(result.edge)
        }
        continue
      }
      edges.push(relationship(
        source.id,
        targetId,
        reference.type ?? 'explicit',
        reference.label ?? `references ${reference.target.kind}`,
        reference.explanation ?? `${source.kind} "${displayName(source)}" references ${reference.target.kind} "${reference.target.name}" at ${reference.path}.`,
      ))
    }
  }

  return { nodes: [...nodesById.values()], edges, diagnostics }
}
