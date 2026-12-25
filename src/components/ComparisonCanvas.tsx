// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useMemo, useState } from 'react'
import { Background, BackgroundVariant, MarkerType, MiniMap, ReactFlow } from '@xyflow/react'
import type { Edge, Node, NodeProps, ReactFlowInstance } from '@xyflow/react'
import { NODE_WIDTH, nodeHeight } from './layoutModel'
import { ResourceCard } from './ResourceCard'
import { useStaticLayout } from './useStaticLayout'
import type { RenderComparison, RenderNodeStatus } from '../rendering/compare'
import type { ResourceNode } from '../core'
import '@xyflow/react/dist/style.css'
import '../styles/comparison.css'

type DiffNode = Node<{ resource: ResourceNode; status: RenderNodeStatus; note?: string }, 'render-diff'>

function DiffNodeView({ data }: NodeProps<DiffNode>) {
  const { resource, status, note } = data
  return (
    <ResourceCard
      resource={resource}
      className={`render-diff-node ${status}`}
      badge={<span className={status === 'unchanged' ? 'visually-hidden' : `status-badge ${status}`}>{status}</span>}
      meta={note && ` · ${note}`}
      label={`${status} ${resource.kind} ${resource.namespace ? `${resource.namespace}/` : ''}${resource.name}`}
    />
  )
}

const edgeColors: Partial<Record<RenderNodeStatus, string>> = { added: 'var(--added)', removed: 'var(--error)' }
const nodeTypes = { 'render-diff': DiffNodeView }

export function ComparisonCanvas({ nodes: items, edges: relationships, theme, label }: {
  nodes: Array<RenderComparison['nodes'][number] & { note?: string }>
  edges: Array<RenderComparison['edges'][number] & { label?: string }>
  theme: 'dark' | 'light'
  label: string
}) {
  const [flow, setFlow] = useState<ReactFlowInstance<DiffNode, Edge> | null>(null)
  const resources = useMemo(() => items.map(({ resource }) => resource), [items])
  const links = useMemo(() => relationships.map(({ relationship }) => relationship), [relationships])
  const positions = useStaticLayout(resources, links)

  // The layout arrives after the first paint, so fit again once the nodes are in place.
  useEffect(() => {
    if (!flow) return
    const frame = requestAnimationFrame(() => void flow.fitView())
    return () => cancelAnimationFrame(frame)
  }, [flow, positions])

  const nodes = useMemo<DiffNode[]>(() => items.map(({ resource, status, note }) => ({
    id: resource.id,
    type: 'render-diff',
    position: positions?.[resource.id] ?? { x: 0, y: 0 },
    hidden: !positions?.[resource.id],
    data: { resource, status, note },
    width: NODE_WIDTH,
    height: nodeHeight(resource),
    style: { width: NODE_WIDTH, height: nodeHeight(resource) },
    draggable: false,
    connectable: false,
  })), [items, positions])
  const edges = useMemo<Edge[]>(() => relationships.map(({ relationship, status, label: edgeLabel }) => ({
    id: relationship.id,
    type: 'smoothstep',
    source: relationship.source,
    target: relationship.target,
    label: edgeLabel ?? relationship.label ?? relationship.type,
    className: `render-diff-edge ${status}`,
    markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: edgeColors[status] },
  })), [relationships])

  return (
    <div className={`render-diff-canvas ${theme}`} role="group" aria-label={label}>
      <ReactFlow
        // React Flow reserves Space for panning and cancels it page-wide, even while typing in the editor.
        panActivationKeyCode={null}
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onInit={setFlow}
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
  )
}
