// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useMemo, useState } from 'react'
import { Background, BackgroundVariant, Handle, MarkerType, MiniMap, Position, ReactFlow } from '@xyflow/react'
import type { Edge, Node, NodeProps } from '@xyflow/react'
import { runLayout } from '../workers/layoutClient'
import { NODE_WIDTH, nodeHeight } from './layoutModel'
import { ChangeSummaryNotice } from './ChangeSummaryNotice'
import type { RenderComparison, RenderNodeStatus } from '../rendering/compare'
import type { ResourceNode } from '../core'
import '@xyflow/react/dist/style.css'

type DiffNode = Node<{ resource: ResourceNode; status: RenderNodeStatus }, 'render-diff'>

function DiffNodeView({ data }: NodeProps<DiffNode>) {
  const { resource, status } = data
  return (
    <div
      className={`resource-node render-diff-node ${resource.category} ${status}`}
      aria-label={`${status} ${resource.kind} ${resource.namespace ? `${resource.namespace}/` : ''}${resource.name}`}
    >
      <Handle type="target" position={Position.Top} isConnectable={false} />
      <Handle type="source" position={Position.Bottom} isConnectable={false} />
      <strong>{resource.kind}</strong>
      <span>{resource.name}</span>
      <small>{resource.namespace || 'Cluster scoped'} · {status}</small>
    </div>
  )
}

const nodeTypes = { 'render-diff': DiffNodeView }

export function RenderDiffGraph({ comparison, theme }: {
  comparison: RenderComparison
  theme: 'dark' | 'light'
}) {
  const [positions, setPositions] = useState<Record<string, { x: number; y: number }>>({})
  useEffect(() => {
    const job = runLayout({
      nodes: comparison.nodes.map(({ resource }) => resource),
      edges: comparison.edges.map(({ relationship }) => relationship),
    })
    void job.promise.then(setPositions).catch(() => setPositions({}))
    return () => job.cancel()
  }, [comparison])

  const nodes = useMemo<DiffNode[]>(() => comparison.nodes.map(({ resource, status }) => ({
    id: resource.id,
    type: 'render-diff',
    position: positions[resource.id] ?? { x: 0, y: 0 },
    data: { resource, status },
    width: NODE_WIDTH,
    height: nodeHeight(resource),
    style: { width: NODE_WIDTH, height: nodeHeight(resource) },
    draggable: false,
    connectable: false,
  })), [comparison, positions])
  const edges = useMemo<Edge[]>(() => comparison.edges.map(({ relationship, status }) => ({
    id: relationship.id,
    source: relationship.source,
    target: relationship.target,
    label: relationship.type,
    className: `render-diff-edge ${status}`,
    markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14 },
  })), [comparison])

  return (
    <section className="render-diff" aria-label="Rendered architecture comparison">
      <ChangeSummaryNotice summary={comparison.summary} removedRelationshipLabel="Removed relationships (Rendered comparison)" />
      <div className="render-diff-legend" aria-label="Comparison legend">
        {(['added', 'removed', 'modified', 'unchanged'] as const).map((status) => <span className={status} key={status}>{status}</span>)}
      </div>
      <div className={`render-diff-canvas ${theme}`}>
        <ReactFlow
          // React Flow reserves Space for panning and cancels it page-wide, even while typing in the editor.
          panActivationKeyCode={null}
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          fitView
          minZoom={0.15}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable
          deleteKeyCode={null}
          attributionPosition="bottom-left"
        >
          <Background variant={BackgroundVariant.Dots} gap={20} size={1} />
          <MiniMap pannable zoomable />
        </ReactFlow>
      </div>
    </section>
  )
}
