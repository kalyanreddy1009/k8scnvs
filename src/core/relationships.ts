// SPDX-License-Identifier: AGPL-3.0-only
import type { LabelSelector, RelationshipType, ResourceRelationship } from './model'

export function matchesLabelSelector(
  selector: LabelSelector,
  labels: Record<string, string>,
): boolean {
  if (!matchesLabels(selector.matchLabels ?? {}, labels)) return false
  return (selector.matchExpressions ?? []).every((requirement) => {
    const exists = Object.hasOwn(labels, requirement.key)
    const value = labels[requirement.key]
    const values = Array.isArray(requirement.values) ? requirement.values : []
    switch (requirement.operator) {
      case 'In':
        return exists && values.includes(value)
      case 'NotIn':
        return !exists || !values.includes(value)
      case 'Exists':
        return exists
      case 'DoesNotExist':
        return !exists
      default:
        return false
    }
  })
}

export function relationship(
  source: string,
  target: string,
  type: RelationshipType,
  label: string,
  explanation: string,
  matchedLabels?: Record<string, string>,
): ResourceRelationship {
  return {
    id: `${source}=>${target}#${type}`,
    source,
    target,
    type,
    label,
    explanation,
    ...(matchedLabels ? { matchedLabels } : {}),
  }
}

export function formatLabels(labels: Record<string, string>): string {
  const entries = Object.entries(labels)
  if (entries.length === 0) return '{}'
  return `{${entries
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}=${value}`)
    .join(', ')}}`
}

export function matchesLabels(
  selector: Record<string, string>,
  labels: Record<string, string>,
): boolean {
  return Object.entries(selector).every(
    ([key, value]) => Object.hasOwn(labels, key) && labels[key] === value,
  )
}
