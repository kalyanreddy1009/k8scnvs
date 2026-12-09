// SPDX-License-Identifier: AGPL-3.0-only
import Elk from 'elkjs/lib/elk.bundled.js'
import type { ElkNode } from 'elkjs/lib/elk.bundled.js'
import type { ResourceNode } from '../core'
import { NODE_WIDTH, nodeHeight } from '../components/layoutModel'

export interface LayoutJobInput {
  nodes: ResourceNode[]
  edges: Array<{ id: string; source: string; target: string }>
}

export async function calculateElkLayout(input: LayoutJobInput): Promise<Record<string, { x: number; y: number }>> {
  const elk = new Elk()
  const graph: ElkNode = {
    id: 'k8scnvs-root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'DOWN',
      'elk.spacing.nodeNode': '36',
      'elk.layered.spacing.nodeNodeBetweenLayers': '48',
      'elk.spacing.edgeNode': '28',
      'elk.layered.crossingMinimization.strategy': 'NONE',
      'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
    },
    children: input.nodes.map((resource) => ({
      id: resource.id,
      width: NODE_WIDTH,
      height: nodeHeight(resource),
    })),
    edges: input.edges.map((relationship) => ({
      id: relationship.id,
      sources: [relationship.source],
      targets: [relationship.target],
    })),
  }
  const result = await elk.layout(graph)
  return Object.fromEntries((result.children ?? []).map((child) => [
    child.id,
    { x: child.x ?? 0, y: child.y ?? 0 },
  ]))
}
