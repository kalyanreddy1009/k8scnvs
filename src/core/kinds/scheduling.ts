// SPDX-License-Identifier: AGPL-3.0-only
import { isRecord, stringRecord } from '../model'
import { matchesLabelSelector } from '../relationships'
import type { LabelSelectorRequirement, NormalizedResource } from '../model'

function toleratesTaint(resource: NormalizedResource, taint: Record<string, unknown>): boolean {
  const tolerations = Array.isArray(resource.spec.tolerations) ? resource.spec.tolerations : []
  return tolerations.some((candidate) => {
    if (!isRecord(candidate)) return false
    const keyMatches = candidate.key === taint.key || (candidate.operator === 'Exists' && candidate.key === undefined)
    const effectMatches = candidate.effect === undefined || candidate.effect === taint.effect
    const valueMatches = candidate.operator === 'Exists' || candidate.value === undefined || candidate.value === taint.value
    return keyMatches && effectMatches && valueMatches
  })
}

function requiredAffinityMatches(resource: NormalizedResource, node: NormalizedResource): boolean {
  const affinity = isRecord(resource.spec.affinity) ? resource.spec.affinity : undefined
  const nodeAffinity = affinity && isRecord(affinity.nodeAffinity) ? affinity.nodeAffinity : undefined
  const required = nodeAffinity && isRecord(nodeAffinity.requiredDuringSchedulingIgnoredDuringExecution)
    ? nodeAffinity.requiredDuringSchedulingIgnoredDuringExecution
    : undefined
  if (!required) return true
  const terms = Array.isArray(required.nodeSelectorTerms) ? required.nodeSelectorTerms : []
  if (terms.length === 0) return true
  const labels = { ...node.labels, 'metadata.name': node.name }
  return terms.some((term) => {
    if (!isRecord(term)) return false
    const matchExpressions = Array.isArray(term.matchExpressions) ? term.matchExpressions as LabelSelectorRequirement[] : []
    const matchFields = Array.isArray(term.matchFields) ? term.matchFields as LabelSelectorRequirement[] : []
    return matchesLabelSelector({ matchExpressions: [...matchExpressions, ...matchFields] }, labels)
  })
}

export function nodeMatchesWorkload(resource: NormalizedResource, node: NormalizedResource): boolean {
  const selector = stringRecord(resource.spec.nodeSelector)
  if (!Object.entries(selector).every(([key, value]) => node.labels[key] === value)) return false
  if (!requiredAffinityMatches(resource, node)) return false
  const taints = Array.isArray(node.spec.taints) ? node.spec.taints : []
  return taints.every((taint) =>
    !isRecord(taint) || taint.effect !== 'NoSchedule' || toleratesTaint(resource, taint))
}

export function eligibleNodes(resource: NormalizedResource, allResources: NormalizedResource[]): NormalizedResource[] {
  return allResources.filter((candidate) => candidate.kind === 'Node' && nodeMatchesWorkload(resource, candidate))
}

export function hasSchedulingRules(resource: NormalizedResource): boolean {
  return typeof resource.spec.nodeName === 'string' && resource.spec.nodeName !== '' ||
    isRecord(resource.spec.nodeSelector) && Object.keys(resource.spec.nodeSelector).length > 0 ||
    isRecord(resource.spec.affinity) ||
    Array.isArray(resource.spec.tolerations) && resource.spec.tolerations.length > 0
}
