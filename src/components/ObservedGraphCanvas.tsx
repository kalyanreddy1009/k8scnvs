// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useMemo, useState } from 'react'
import { Background, BackgroundVariant, MarkerType, MiniMap, ReactFlow } from '@xyflow/react'
import type { Edge, Node, NodeProps, ReactFlowInstance } from '@xyflow/react'
import { NODE_WIDTH, nodeHeight } from './layoutModel'
import { ResourceCard } from './ResourceCard'
import { MINIMAP_MIN_CARDS } from './graphUtils'
import { categoryColors } from './resourceCategories'
import { useStaticLayout } from './useStaticLayout'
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
    <ResourceCard
      resource={resource}
      className={`observed-node observed${driftStatus ? ` drift-${driftStatus}` : ''}`}
      data-drift-status={driftStatus}
      label={`Observed ${resource.kind} ${resource.namespace ? `${resource.namespace}/` : ''}${resource.name}`}
      // Everything here is observed, so a drift status is the more useful thing to show when there is one.
      badge={driftStatus
        ? <span className={`status-badge ${driftStatus}`}>{driftStatus}</span>
        : <span className="provenance-badge observed">observed</span>}
      meta={phase && ` · ${phase}`}
      detail={resource.observed && `rv ${resource.observed.resourceVersion} · uid ${resource.observed.uid}`}
    />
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
  const positions = useStaticLayout(graph.nodes, graph.edges)
  const [flow, setFlow] = useState<ReactFlowInstance<ObservedNode, Edge> | null>(null)
  const laidOut = positions !== null

  // The first layout arrives after the first paint. Later ones keep the view people have chosen.
  useEffect(() => {
    if (!flow || !laidOut) return
    const frame = requestAnimationFrame(() => void flow.fitView())
    return () => cancelAnimationFrame(frame)
  }, [flow, laidOut])

  const driftStatuses = useMemo(() => new Map(drift?.nodes.map((node) => [node.resource.id, node.status] as const) ?? []), [drift])
  const nodes = useMemo<ObservedNode[]>(() => graph.nodes.map((resource) => ({
    id: resource.id,
    type: 'observed',
    position: positions?.[resource.id] ?? { x: 0, y: 0 },
    hidden: !positions?.[resource.id],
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
      type: 'smoothstep',
      source: relationship.source,
      target: relationship.target,
      label: relationship.label,
      className: 'observed-edge',
      markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: 'var(--info)' },
    })),
    ...telemetryEdges.map((relationship) => ({
      id: relationship.id,
      type: 'smoothstep',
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
    <div className={`observed-graph-canvas ${theme}`} role="group" aria-label="Observed cluster architecture">
      <div className="observed-graph-legend" role="group" aria-label="Graph relationship legend">
        <span><i className="observed" aria-hidden="true" />Observed runtime relationship</span>
        <span><i className="telemetry" aria-hidden="true" />Measured telemetry traffic</span>
        <span><i className="intended" aria-hidden="true" />Intended relationships (Studio)</span>
      </div>
      <div className="observed-graph-stage">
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
          {nodes.length >= MINIMAP_MIN_CARDS && (
            <MiniMap
              className="graph-minimap"
              pannable
              zoomable
              nodeColor={(node) => categoryColors[theme][(node as ObservedNode).data.resource.category]}
              nodeStrokeWidth={0}
            />
          )}
        </ReactFlow>
      </div>
    </div>
  )
}
