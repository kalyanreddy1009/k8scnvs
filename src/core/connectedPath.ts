// SPDX-License-Identifier: AGPL-3.0-only
import type { ResourceRelationship } from './model'

type Link = Pick<ResourceRelationship, 'id' | 'source' | 'target'>

/** What a resource is connected to, with each part's place in the order: 0 is where the path begins. */
export interface ConnectedPath {
  nodes: ReadonlyMap<string, number>
  edges: ReadonlyMap<string, number>
}

const EMPTY_PATH: ConnectedPath = { nodes: new Map(), edges: new Map() }

/** Steps from `start` to everything that can be reached one way along the links. Each link is looked at once. */
function hopsFrom(start: string, next: ReadonlyMap<string, Link[]>, end: 'source' | 'target') {
  const hops = new Map([[start, 0]])
  const links = new Map<string, number>()
  const queue = [start]
  for (let index = 0; index < queue.length; index += 1) {
    const hop = hops.get(queue[index])!
    for (const link of next.get(queue[index]) ?? []) {
      links.set(link.id, hop)
      if (hops.has(link[end])) continue
      hops.set(link[end], hop + 1)
      queue.push(link[end])
    }
  }
  return { hops, links }
}

function groupBy(links: readonly Link[], end: 'source' | 'target'): Map<string, Link[]> {
  const groups = new Map<string, Link[]>()
  for (const link of links) {
    const group = groups.get(link[end])
    if (group) group.push(link)
    else groups.set(link[end], [link])
  }
  return groups
}

/**
 * Everything that leads to `start` and everything it leads to, such as Ingress, Service, Pods. It does not turn round
 * on the way: a second Service of the same Pods is not part of the first one's path.
 */
export function connectedPath(links: readonly Link[], start: string | null | undefined): ConnectedPath {
  if (!start) return EMPTY_PATH
  const after = hopsFrom(start, groupBy(links, 'source'), 'target')
  const before = hopsFrom(start, groupBy(links, 'target'), 'source')
  // The search goes outwards, so the last one found is the furthest away.
  const lead = [...before.hops.values()].at(-1)!
  const nodes = new Map([...before.hops].map(([id, hop]) => [id, lead - hop]))
  for (const [id, hop] of after.hops) if (!nodes.has(id)) nodes.set(id, lead + hop)
  const edges = new Map([...before.links].map(([id, hop]) => [id, lead - hop - 1]))
  for (const [id, hop] of after.links) if (!edges.has(id)) edges.set(id, lead + hop)
  return { nodes, edges }
}
