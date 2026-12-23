// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useMemo, useState } from 'react'
import { Background, BackgroundVariant, Handle, MarkerType, MiniMap, Panel, Position, ReactFlow } from '@xyflow/react'
import type { Edge, Node, NodeProps } from '@xyflow/react'
import { runLayout } from '../workers/layoutClient'
import { NODE_WIDTH, nodeHeight } from './layoutModel'
import type { ResourceGraph, ResourceNode } from '../core'
import type { DriftNodeStatus, DriftResult } from '../observed/drift'
import type { TelemetryTrafficEdge } from '../telemetry/traffic'
import '@xyflow/react/dist/style.css'

type ObservedNode = Node<{ resource: ResourceNode; driftStatus?: DriftNodeStatus }, 'observed'>

function ObservedNodeView({ data }: NodeProps<ObservedNode>) {
  const { resource, driftStatus } = data
  const phase = resource.raw && typeof resource.raw.status === 'object' && resource.raw.status !== null && 'phase' in resource.raw.status
    ? String((resource.raw.status as Record<string, unknown>).phase)
    : null
  return (
    <div className={`resource-node observed-node ${resource.category} observed${driftStatus ? ` drift-${driftStatus}` : ''}`} data-drift-status={driftStatus} aria-label={`Observed ${resource.kind} ${resource.namespace ? `${resource.namespace}/` : ''}${resource.name}`}>
      <Handle type="target" position={Position.Top} isConnectable={false} />
      <Handle type="source" position={Position.Bottom} isConnectable={false} />
      <div className="observed-node-heading">
        <strong>{resource.kind}</strong>
        <div className="observed-node-badges">
          <span className="provenance-badge observed">observed</span>
          {driftStatus && <span className={`drift-badge ${driftStatus}`}>{driftStatus}</span>}
        </div>
      </div>
      <span className="observed-node-name">{resource.name}</span>
      <small>{resource.namespace || 'Cluster scoped'}{phase ? ` · ${phase}` : ''}</small>
      {resource.observed && <small>rv {resource.observed.resourceVersion} · uid {resource.observed.uid}</small>}
    </div>
  )
}

const nodeTypes = { observed: ObservedNodeView }

interface ObservedGraphCanvasProps {
  graph: ResourceGraph
  drift?: DriftResult | null
  theme: 'dark' | 'light'
  telemetryEdges?: TelemetryTrafficEdge[]
}

export function ObservedGraphCanvas({ graph, drift = null, theme, telemetryEdges = [] }: ObservedGraphCanvasProps) {
  const [positions, setPositions] = useState<Record<string, { x: number; y: number }>>({})
  useEffect(() => {
    const job = runLayout({
      nodes: graph.nodes,
      edges: graph.edges.map((edge) => ({ id: edge.id, source: edge.source, target: edge.target })),
    })
    void job.promise.then(setPositions).catch(() => setPositions({}))
    return () => job.cancel()
  }, [graph])

  const driftStatuses = useMemo(() => new Map(drift?.nodes.map((node) => [node.resource.id, node.status] as const) ?? []), [drift])
  const nodes = useMemo<ObservedNode[]>(() => graph.nodes.map((resource) => ({
    id: resource.id,
    type: 'observed',
    position: positions[resource.id] ?? { x: 0, y: 0 },
    data: { resource, driftStatus: driftStatuses.get(resource.id) },
    width: NODE_WIDTH,
    height: nodeHeight(resource),
    style: { width: NODE_WIDTH, height: nodeHeight(resource) },
    draggable: false,
    connectable: false,
  })), [graph, positions, driftStatuses])
  const edges = useMemo<Edge[]>(() => [
    ...graph.edges.map((relationship) => ({
      id: relationship.id,
      source: relationship.source,
      target: relationship.target,
      label: relationship.label,
      className: 'observed-edge',
      markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14 },
    })),
    ...telemetryEdges.map((relationship) => ({
      id: relationship.id,
      source: relationship.source,
      target: relationship.target,
      label: `${relationship.provider} ${relationship.metric}: ${relationship.value}`,
      className: 'telemetry-edge',
      animated: false,
      ariaLabel: `Measured telemetry from ${relationship.provider}, metric ${relationship.metric}, at ${relationship.timestamp}, value ${relationship.value}`,
      markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: 'var(--warning)' },
    })),
  ], [graph.edges, telemetryEdges])

  return (
    <div className={`observed-graph-canvas ${theme}`} aria-label="Observed cluster architecture">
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
        <Panel position="top-left" className="observed-graph-legend" role="group" aria-label="Graph relationship legend">
          <span><i className="observed" aria-hidden="true" />Observed runtime relationship</span>
          <span><i className="telemetry" aria-hidden="true" />Measured telemetry traffic</span>
          <span><i className="intended" aria-hidden="true" />Intended relationships (Studio)</span>
        </Panel>
        <MiniMap pannable zoomable />
      </ReactFlow>
    </div>
  )
}
