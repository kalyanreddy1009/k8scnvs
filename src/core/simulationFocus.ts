// SPDX-License-Identifier: AGPL-3.0-only
import { connectedPath } from './connectedPath'
import type { ResourceGraph, ResourceNode, ResourceRelationship } from './model'
import type { SimulationResult } from './simulationTypes'

const WORKLOAD_PARTS = ['ReplicaSet', 'Pod', 'PodGroup']
const SCHEDULING_KINDS = ['Deployment', 'ReplicaSet', 'StatefulSet', 'DaemonSet', 'Job', 'Pod', 'PodGroup']
const POD_KINDS = ['Pod', 'PodGroup']
const MOUNT_KINDS = ['Pod', 'PodGroup', 'Deployment', 'StatefulSet', 'ReplicaSet']
const SERVICE_PODS = ['Service', 'Pod', 'PodGroup']

/** The PodGroup that holds the start card, so a Pod in a group is shown as the group it belongs to. */
function groupOf(startId: string, graphs: readonly ResourceGraph[]): string {
  for (const graph of graphs) {
    const group = graph.nodes.find((node) => node.members?.some((member) => member.id === startId))
    if (group) return group.id
  }
  return startId
}

/**
 * The cards a step is about, in graph order. A step with no start card points at nothing, so the answer is empty.
 */
export function simulationFocus(stepId: string, result: SimulationResult, before: ResourceGraph): string[] {
  if (!result.sourceResourceId) return []
  const graphs = [before, result.graph]
  const start = groupOf(result.sourceResourceId, graphs)

  const nodes = new Map<string, ResourceNode>()
  for (const node of [...result.graph.nodes, ...before.nodes]) if (!nodes.has(node.id)) nodes.set(node.id, node)
  const links = new Map<string, ResourceRelationship>()
  for (const edge of [...before.edges, ...result.graph.edges]) if (!links.has(edge.id)) links.set(edge.id, edge)

  const path = connectedPath([...links.values()], start)
  const reach = (kinds: readonly string[]) => [...path.nodes.keys()].filter((id) => kinds.includes(nodes.get(id)?.kind ?? ''))
  const kindsOf = (kinds: readonly string[]) => [...nodes.values()].filter((node) => kinds.includes(node.kind)).map((node) => node.id)
  const withStart = (ids: readonly string[]) => [start, ...ids]

  let picked: string[]
  switch (stepId) {
    case 'desired-replicas':
    case 'readiness':
    case 'requests':
    case 'claim':
      picked = [start]
      break
    case 'expected-pods':
      picked = withStart(reach(WORKLOAD_PARTS))
      break
    case 'service-selection':
    case 'endpoints': {
      const selected = [...links.values()]
        .filter((edge) => edge.type === 'selector' && path.nodes.has(edge.target) && POD_KINDS.includes(nodes.get(edge.target)?.kind ?? ''))
        .flatMap((edge) => [edge.source, edge.target])
      picked = [...selected, ...reach(['EndpointSlice'])]
      break
    }
    case 'replacement':
      picked = reach(SCHEDULING_KINDS)
      break
    case 'candidates':
    case 'blockers':
      picked = kindsOf(['Node'])
      break
    case 'entry':
      picked = [start]
      break
    case 'backend':
      picked = withStart(reach(['Service']))
      break
    case 'pods':
    case 'ports':
      picked = reach(SERVICE_PODS)
      break
    case 'traffic':
      picked = [...path.nodes.keys()]
      break
    case 'binding':
      picked = withStart(reach(['PersistentVolume']))
      break
    case 'class':
      picked = withStart(reach(['StorageClass']))
      break
    case 'mounts':
      picked = withStart(reach(MOUNT_KINDS))
      break
    default:
      return []
  }

  // Candidates, blockers and selectors fall back to the start card when they find nothing.
  const wanted = new Set(picked)
  const focus = [...nodes.keys()].filter((id) => wanted.has(id))
  if (focus.length > 0) return focus
  return nodes.has(start) ? [start] : []
}
