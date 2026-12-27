// SPDX-License-Identifier: AGPL-3.0-only
import { apiGroup, isRecord, stringRecord } from '../../model'
import { matchesLabelSelector } from '../../relationships'
import type { LabelSelector, LabelSelectorRequirement, NormalizedResource } from '../../model'
import type { ResourceKindModule, ResourceReference } from '../shared'

type Groups = string | readonly string[]

/** Resources of one group/kind, plus a lazily built index from "key=value" to the resources carrying that label. */
interface Bucket {
  resources: NormalizedResource[]
  byLabel?: Map<string, NormalizedResource[]>
}
type KindIndex = Map<string, Bucket>

/** One index per resource list, so each lookup is a bucket read instead of a scan. */
const indexes = new WeakMap<readonly NormalizedResource[], KindIndex>()

function indexFor(all: readonly NormalizedResource[]): KindIndex {
  const cached = indexes.get(all)
  if (cached) return cached
  const index: KindIndex = new Map()
  for (const resource of all) {
    const key = `${apiGroup(resource.apiVersion)}/${resource.kind}`
    const bucket = index.get(key)
    if (bucket) bucket.resources.push(resource)
    else index.set(key, { resources: [resource] })
  }
  indexes.set(all, index)
  return index
}

function bucketsFor(all: readonly NormalizedResource[], group: Groups, kind: string): Bucket[] {
  const index = indexFor(all)
  const groups = typeof group === 'string' ? [group] : group
  return groups.flatMap((name) => index.get(`${name}/${kind}`) ?? [])
}

function labelIndex(bucket: Bucket): Map<string, NormalizedResource[]> {
  if (bucket.byLabel) return bucket.byLabel
  const byLabel = new Map<string, NormalizedResource[]>()
  for (const resource of bucket.resources) {
    for (const [key, value] of Object.entries(resource.labels)) {
      const pair = labelPair(key, value)
      const list = byLabel.get(pair)
      if (list) list.push(resource)
      else byLabel.set(pair, [resource])
    }
  }
  bucket.byLabel = byLabel
  return byLabel
}

function labelPair(key: string, value: string): string {
  return `${key}\u0000${value}`
}

/** The smallest list that can hold every match: the narrowest matchLabels pair, or all resources without one. */
function narrowest(bucket: Bucket, matchLabels: Record<string, string>): NormalizedResource[] {
  const pairs = Object.entries(matchLabels).map(([key, value]) => labelPair(key, value))
  if (pairs.length === 0) return bucket.resources
  const byLabel = labelIndex(bucket)
  return pairs.reduce<NormalizedResource[]>((best, pair) => {
    const list = byLabel.get(pair) ?? []
    return list.length < best.length ? list : best
  }, bucket.resources)
}

/** The resource of that kind with that name in that namespace, if the project holds it. */
export function findNamed(
  all: readonly NormalizedResource[],
  group: Groups,
  kind: string,
  namespace: string,
  name: string,
): NormalizedResource | undefined {
  if (name === '') return undefined
  return bucketsFor(all, group, kind).flatMap((bucket) => bucket.resources)
    .find((resource) => resource.namespace === namespace && resource.name === name)
}

/** Resources of that kind whose labels match the selector. An undefined selector matches nothing; `{}` matches all. */
export function findByLabels(
  all: readonly NormalizedResource[],
  group: Groups,
  kind: string,
  selector: LabelSelector | undefined,
  namespaces: string[] | 'all',
): NormalizedResource[] {
  if (!selector) return []
  const allowed = namespaces === 'all' ? undefined : new Set(namespaces)
  const matchLabels = stringRecord(selector.matchLabels)
  return bucketsFor(all, group, kind).flatMap((bucket) => narrowest(bucket, matchLabels)).filter((resource) =>
    (!allowed || allowed.has(resource.namespace)) && matchesLabelSelector(selector, resource.labels))
}

/** A link to a resource already known to be in the project. The target keeps its own apiVersion. */
export function linkTo(
  path: string,
  target: NormalizedResource,
  label: string,
  type: NonNullable<ResourceReference['type']> = 'explicit',
): ResourceReference {
  return {
    path,
    target: { apiVersion: target.apiVersion, kind: target.kind, namespace: target.namespace, name: target.name },
    type,
    label,
  }
}

/** A non-empty list of strings, or undefined when the list is empty or holds anything else. */
function stringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined
  return value.every((item) => typeof item === 'string') ? [...value] : undefined
}

/** One matchExpressions entry, or undefined when Kubernetes would reject it. */
function requirement(item: unknown): LabelSelectorRequirement | undefined {
  if (!isRecord(item) || typeof item.key !== 'string') return undefined
  const operator = item.operator
  if (operator === 'In' || operator === 'NotIn') {
    const values = stringList(item.values)
    return values ? { key: item.key, operator, values } : undefined
  }
  if (operator === 'Exists' || operator === 'DoesNotExist') {
    const hasValues = Array.isArray(item.values) && item.values.length > 0
    return hasValues ? undefined : { key: item.key, operator }
  }
  return undefined
}

/** matchLabels must be an object whose values are all strings. Absent or null means none. */
function labelsFrom(value: unknown): Record<string, string> | undefined {
  if (value === undefined || value === null) return {}
  if (!isRecord(value)) return undefined
  const labels = stringRecord(value)
  return Object.keys(labels).length === Object.keys(value).length ? labels : undefined
}

/** matchExpressions must be an array of valid requirements. Absent or null means none. */
function expressionsFrom(value: unknown): LabelSelectorRequirement[] | undefined {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) return undefined
  const requirements = value.map(requirement)
  return requirements.every((item): item is LabelSelectorRequirement => item !== undefined) ? requirements : undefined
}

/**
 * Reads a label selector from untrusted YAML. An invalid selector is no selector at all: Kubernetes rejects it,
 * and leaving out the bad part would widen it. So it returns undefined, which matches nothing.
 */
export function selectorFrom(value: unknown): LabelSelector | undefined {
  if (!isRecord(value)) return undefined
  const matchLabels = labelsFrom(value.matchLabels)
  const matchExpressions = expressionsFrom(value.matchExpressions)
  if (matchLabels === undefined || matchExpressions === undefined) return undefined
  return { matchLabels, matchExpressions }
}

/** Links to the resources a selector picks out, one reference each. */
export function linkSelected(
  all: readonly NormalizedResource[],
  path: string,
  group: Groups,
  kind: string,
  selector: unknown,
  namespaces: string[] | 'all',
  label: string,
): ResourceReference[] {
  return findByLabels(all, group, kind, selectorFrom(selector), namespaces)
    .map((target) => linkTo(path, target, label, 'selector'))
}

/** The one resource of that kind and name in the project. Undefined when there are none or several. */
export function findOnlyNamed(
  all: readonly NormalizedResource[],
  group: Groups,
  kind: string,
  name: string,
): NormalizedResource | undefined {
  if (name === '') return undefined
  const matches = bucketsFor(all, group, kind).flatMap((bucket) => bucket.resources).filter((resource) => resource.name === name)
  return matches.length === 1 ? matches[0] : undefined
}

/** Links to a resource a field names by string. Non-strings and empty strings link nothing. */
export function linkNamed(
  all: readonly NormalizedResource[],
  path: string,
  group: Groups,
  kind: string,
  namespace: string,
  name: unknown,
  label: string,
): ResourceReference[] {
  if (typeof name !== 'string') return []
  const target = findNamed(all, group, kind, namespace, name)
  return target ? [linkTo(path, target, label)] : []
}

export interface NamedRef {
  group: string
  kind: string
  name: string
  namespace: string
}

/**
 * Reads an object reference: kind, name, optional namespace, and apiVersion or apiGroup.
 * The fallback supplies a kind or group the reference may omit. Without a group the reference is not read.
 */
export function namedRef(
  value: unknown,
  namespace: string,
  fallback: { kind?: string; group?: string } = {},
): NamedRef | undefined {
  if (!isRecord(value) || typeof value.name !== 'string' || value.name === '') return undefined
  const kind = typeof value.kind === 'string' ? value.kind : fallback.kind
  const group = typeof value.apiVersion === 'string'
    ? apiGroup(value.apiVersion)
    : typeof value.apiGroup === 'string' ? value.apiGroup : fallback.group
  if (kind === undefined || group === undefined) return undefined
  return {
    group,
    kind,
    name: value.name,
    namespace: typeof value.namespace === 'string' ? value.namespace : namespace,
  }
}

/** Links to the object an object reference names, when the project holds it. */
export function linkRef(
  all: readonly NormalizedResource[],
  path: string,
  value: unknown,
  namespace: string,
  label: string,
  fallback: { kind?: string; group?: string } = {},
): ResourceReference[] {
  const ref = namedRef(value, namespace, fallback)
  if (!ref) return []
  const target = findNamed(all, ref.group, ref.kind, ref.namespace, ref.name)
  return target ? [linkTo(path, target, label)] : []
}

/** Registers a module under the same `group/kind` key the registry uses. */
export function entry(module: ResourceKindModule): readonly [string, ResourceKindModule] {
  return [`${apiGroup(module.apiVersion)}/${module.kind}`, module]
}

/** Object entries of a list. Anything else in the list is ignored. */
export function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : []
}

/** Every platform explanation ends with this, because the kinds ship without a schema. */
export const UNCHECKED_SCHEMA = 'Its schema is not bundled, so k8scnvs does not check its fields.'
