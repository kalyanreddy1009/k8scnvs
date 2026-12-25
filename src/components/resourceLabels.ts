// SPDX-License-Identifier: AGPL-3.0-only
import type { ResourceNode } from '../core'

export function kindLabel(resource: ResourceNode): string {
  return resource.missing ? `Missing ${resource.missing.kind}` : resource.kind
}

export function placeLabel(resource: ResourceNode): string {
  if (resource.missing) return 'not found in this project'
  if (resource.scope === 'unknown') return 'Scope unknown'
  return resource.namespace || 'Cluster scoped'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** What a Service does, in one line. Other kinds have nothing to add. */
export function serviceSummary(resource: ResourceNode): string | null {
  const spec = resource.kind === 'Service' ? resource.raw?.spec : undefined
  if (!isRecord(spec)) return null
  const selector = isRecord(spec.selector)
    ? Object.entries(spec.selector)
      .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
      .map(([key, value]) => `${key}=${value}`)
      .join(', ')
    : ''
  const type = typeof spec.type === 'string' ? spec.type : ''
  return [type, selector && `selects ${selector}`].filter(Boolean).join(' · ') || null
}
