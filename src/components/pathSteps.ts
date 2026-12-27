// SPDX-License-Identifier: AGPL-3.0-only
import type { ResourceNode } from '../core'

const MAX_AFTER_STEPS = 5
const AFTER_SHOWN_FIRST = 3
const AFTER_SHOWN_LAST = 2
const MAX_BEFORE_KINDS = 4
const BEFORE_KINDS_SHOWN = 3
const ELLIPSIS = '…'
/** The same separator the card uses between a name and its "expected" mark (see ResourceName.tsx). */
const EXPECTED = ' · expected '

/** A PodGroup stands for its members, so it is counted and named as Pods. */
const GROUP_KIND = 'PodGroup'

interface KindCount {
  kind: string
  count: number
}

function pluralKind(kind: string): string {
  if (/ss$/.test(kind)) return `${kind}es`
  if (/[^aeiou]y$/.test(kind)) return `${kind.slice(0, -1)}ies`
  if (kind.endsWith('s')) return kind
  return `${kind}s`
}

function cardCount(node: ResourceNode): number {
  return node.kind === GROUP_KIND ? node.memberCount ?? 1 : 1
}

function kindText({ kind, count }: KindCount): string {
  if (count === 1) return kind === GROUP_KIND ? 'Pod' : kind
  return `${count} ${kind === GROUP_KIND ? 'Pods' : pluralKind(kind)}`
}

/** The kinds of these cards, in the order they first appear, with how many cards of each there are. */
function kindCounts(nodes: readonly ResourceNode[]): KindCount[] {
  const counts = new Map<string, number>()
  for (const node of nodes) counts.set(node.kind, (counts.get(node.kind) ?? 0) + cardCount(node))
  return [...counts].map(([kind, count]) => ({ kind, count }))
}

function groupByHop(nodes: readonly ResourceNode[], order: ReadonlyMap<string, number>): Map<number, ResourceNode[]> {
  const groups = new Map<number, ResourceNode[]>()
  for (const node of nodes) {
    const hop = order.get(node.id)
    if (hop === undefined) continue
    const group = groups.get(hop)
    if (group) group.push(node)
    else groups.set(hop, [node])
  }
  return groups
}

/** The kinds before the chosen card, furthest first. Each kind is named once. */
function beforeText(before: readonly ResourceNode[]): string | null {
  const kinds = kindCounts(before)
  if (kinds.length === 0) return null
  if (kinds.length <= MAX_BEFORE_KINDS) return kinds.map(kindText).join(', ')
  const more = kinds.length - BEFORE_KINDS_SHOWN
  const shown = kinds.slice(0, BEFORE_KINDS_SHOWN).map(kindText).join(', ')
  return `${shown} and ${more} more ${more === 1 ? 'kind' : 'kinds'}`
}

/** The chosen card's own short name, as the card shows it, with its kind in front unless the name has it. */
function chosenText(node: ResourceNode): string {
  const name = (node.missing?.name ?? node.name).replace(EXPECTED, ' · ')
  const kind = node.kind === GROUP_KIND ? 'Pods' : node.kind
  return name.includes(kind) ? name : `${kind} ${name}`
}

/** The cards after the chosen one: one text per step, with kinds and counts but no names. */
function afterTexts(after: readonly ResourceNode[], order: ReadonlyMap<string, number>): string[] {
  const groups = groupByHop(after, order)
  const texts = [...groups]
    .sort(([left], [right]) => left - right)
    .map(([, group]) => kindCounts(group).map(kindText).join(', '))
  if (texts.length <= MAX_AFTER_STEPS) return texts
  return [...texts.slice(0, AFTER_SHOWN_FIRST), ELLIPSIS, ...texts.slice(-AFTER_SHOWN_LAST)]
}

/**
 * The path as short texts, in order: what comes before the chosen card, the card itself, then what it leads to.
 * Cards before it are named by kind only, since the path does not say how they are named.
 */
export function pathSteps(nodes: readonly ResourceNode[], order: ReadonlyMap<string, number>, selectedId: string): string[] {
  const chosenHop = order.get(selectedId)
  const chosen = nodes.find((node) => node.id === selectedId)
  if (chosenHop === undefined || !chosen) return []
  const hopOf = (node: ResourceNode) => order.get(node.id) ?? 0
  const placed = nodes.filter((node) => order.has(node.id)).sort((left, right) => hopOf(left) - hopOf(right))
  const before = placed.filter((node) => hopOf(node) < chosenHop)
  const after = placed.filter((node) => hopOf(node) > chosenHop)
  const previous = beforeText(before)
  return [
    ...(previous ? [previous] : []),
    chosenText(chosen),
    ...afterTexts(after, order),
  ]
}
