// SPDX-License-Identifier: AGPL-3.0-only
import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Background,
  BackgroundVariant,
  BaseEdge,
  EdgeLabelRenderer,
  getSmoothStepPath,
  Handle,
  MarkerType,
  MiniMap,
  NodeChangeset,
  Panel,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useNodesInitialized,
  useReactFlow,
  ViewportPortal,
} from '@xyflow/react'
import type {
  Edge,
  EdgeProps,
  Node,
  NodeProps,
} from '@xyflow/react'
import { runLayout } from '../workers/layoutClient'
import {
  Box,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Database,
  FileCode2,
  Maximize2,
  Network,
  Server,
  Shield,
  Workflow,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type {
  ResourceCategory,
  ResourceNode as CoreResourceNode,
  ResourceRelationship,
  RelationshipType,
} from '../core'
import {
  DEFAULT_SOURCE,
  isBlankYaml,
  selectDisplayedGraph,
  useWorkspaceStore,
} from '../store/workspace'
import {
  applyDraggedPositions,
  edgeLabelOffsets,
  initialLayoutCommitEnds,
  mergeGraphLayouts,
  orderResourceNodes,
  planGraphLayout,
  relationshipTypes,
} from './graphUtils'
import { boundaryGroups, filterGraphByView, GRAPH_VIEW_MODES } from './graphViews'
import type { GraphViewMode } from './graphViews'
import { NODE_WIDTH, nodeHeight } from './layoutModel'
import '@xyflow/react/dist/style.css'

const FIT_VIEW_PADDING = { top: 24, right: 24, bottom: 80, left: 24 }
// Below this zoom, resource names are too small to read.
const READABLE_ZOOM = 0.6
const REVEAL_ZOOM = 0.9

/** The minimap moves the canvas without a move event, so it is recognised by where the input lands. */
function isInMinimap(target: EventTarget): boolean {
  return target instanceof Element && target.closest('.graph-minimap') !== null
}

const nodeTypes = { resource: ResourceNodeView }
const edgeTypes = { resource: ResourceEdgeView }
const categoryIcons: Record<ResourceCategory, LucideIcon> = {
  workload: Box,
  network: Network,
  storage: Database,
  configuration: FileCode2,
  security: Shield,
  infrastructure: Server,
  unknown: CircleHelp,
}
const categoryColors: Record<ResourceCategory, string> = {
  workload: '#6f9ff8',
  network: '#55c4d8',
  storage: '#d89b5b',
  configuration: '#d7b85c',
  security: '#b697e6',
  infrastructure: '#94a0af',
  unknown: '#7d8591',
}
const lightCategoryColors: Record<ResourceCategory, string> = {
  workload: '#2468b4',
  network: '#087788',
  storage: '#a64b12',
  configuration: '#7c5800',
  security: '#7952a8',
  infrastructure: '#5f6875',
  unknown: '#5f6875',
}

interface ResourceNodeData extends Record<string, unknown> {
  resource: CoreResourceNode
  expanded?: boolean
  onToggleGroup?: () => void
}

interface ResourceEdgeData extends Record<string, unknown> {
  relationship: ResourceRelationship
  labelOffset: number
  highlightType?: RelationshipType
}

interface NamespaceBoundaryData extends Record<string, unknown> {
  label: string
  collapsed: boolean
  onToggle: () => void
}

type CanvasNode = Node<ResourceNodeData, 'resource'>
type CanvasResourceNode = CanvasNode

interface BoundaryProjection {
  id: string
  position: { x: number; y: number }
  width: number
  height: number
  data: NamespaceBoundaryData
}
type CanvasEdge = Edge<ResourceEdgeData, 'resource'>
type LayoutStatus = 'loading' | 'ready' | 'empty' | 'error'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function serviceSummary(resource: CoreResourceNode): string | null {
  if (resource.kind !== 'Service') return null
  const rawSpec = resource.raw?.spec
  if (!isRecord(rawSpec)) return null
  const details: string[] = []
  if (typeof rawSpec.type === 'string') details.push(rawSpec.type)
  if (
    typeof rawSpec.selector === 'object' &&
    rawSpec.selector !== null &&
    !Array.isArray(rawSpec.selector)
  ) {
    const selector = Object.entries(rawSpec.selector)
      .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
      .map(([key, value]) => `${key}=${value}`)
      .join(', ')
    if (selector) details.push(`selector: ${selector}`)
  }
  return details.length > 0 ? details.join(' · ') : null
}

function createNode(resource: CoreResourceNode): CanvasResourceNode {
  return {
    id: resource.id,
    type: 'resource',
    position: { x: 0, y: 0 },
    data: { resource },
    width: NODE_WIDTH,
    height: nodeHeight(resource),
    style: { width: NODE_WIDTH, height: nodeHeight(resource) },
  }
}

function NamespaceBoundaryView({ data }: { data: NamespaceBoundaryData }) {
  return (
    <div className="namespace-boundary">
      <button type="button" onClick={data.onToggle} aria-expanded={!data.collapsed}>
        {data.collapsed ? 'Expand' : 'Collapse'} {data.label}
      </button>
    </div>
  )
}

function ResourceNodeView({ data, selected }: NodeProps<CanvasResourceNode>) {
  const { resource } = data
  const Icon = categoryIcons[resource.category]
  return (
    <div
      className={`resource-node ${resource.category} ${resource.provenance}${selected ? ' selected' : ''}`}
    >
      <Handle
        className="resource-handle"
        type="target"
        position={Position.Top}
        isConnectable={false}
      />
      <Handle
        className="resource-handle"
        type="source"
        position={Position.Bottom}
        isConnectable={false}
      />
      <div className="resource-node-heading">
        <span className="resource-kind">
          <Icon size={15} strokeWidth={1.8} aria-hidden="true" />
          {resource.kind}
        </span>
        <span className={`provenance-badge ${resource.provenance}`}>
          {resource.provenance}
        </span>
      </div>
      <div className="resource-node-name">{resource.name}</div>
      <div className="resource-node-namespace">
        {resource.scope === 'unknown' ? 'Scope unknown' : resource.namespace || 'Cluster scoped'}
      </div>
      <div className="resource-node-detail">
        {resource.replicas !== undefined && (
          <span>{resource.replicas} replicas</span>
        )}
        {serviceSummary(resource) && (
          <span className="service-node-detail" title={serviceSummary(resource) ?? undefined}>
            {serviceSummary(resource)}
          </span>
        )}
        {resource.containers.length > 0 && (
          <>
            <span className="container-label">Containers</span>
            <div className="node-container-list">
              {resource.containers.map((container, index) => (
                <span key={`${container.name}-${index}`}>{container.name || 'unnamed'}</span>
              ))}
            </div>
          </>
        )}
      </div>
      {resource.kind === 'PodGroup' && (
        <button
          className="pod-group-toggle"
          type="button"
          aria-expanded={data.expanded ?? false}
          aria-label={`${data.expanded ? 'Collapse' : 'Expand'} ${resource.memberCount ?? 0} expected Pods`}
          onClick={(event) => {
            event.stopPropagation()
            data.onToggleGroup?.()
          }}
          onKeyDown={(event) => event.stopPropagation()}
        >
          {data.expanded ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
          {data.expanded ? 'Collapse' : 'Expand'} {resource.memberCount ?? 0} Pods
        </button>
      )}
    </div>
  )
}

function ResourceEdgeView({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  selected,
  markerEnd,
}: EdgeProps<CanvasEdge>) {
  if (!data) return null
  const [path, labelX, labelY] = getSmoothStepPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    borderRadius: 8,
  })
  const label =
    data.relationship.type === 'selector'
      ? 'selector'
      : data.relationship.type
  const mostlyVertical = Math.abs(targetY - sourceY) >= Math.abs(targetX - sourceX)
  const adjustedLabelX = labelX + (mostlyVertical ? data.labelOffset : 0)
  const adjustedLabelY = labelY + (mostlyVertical ? 0 : data.labelOffset)
  const dimmed = data.highlightType !== undefined && data.highlightType !== data.relationship.type

  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        markerEnd={markerEnd}
        className={`resource-edge ${data.relationship.type}${selected ? ' selected' : ''}${dimmed ? ' dimmed' : ''}`}
      />
      <EdgeLabelRenderer>
        <span
          className={`resource-edge-label ${data.relationship.type}${selected ? ' selected' : ''}${dimmed ? ' dimmed' : ''}`}
          style={{ transform: `translate(-50%, -50%) translate(${adjustedLabelX}px, ${adjustedLabelY}px)` }}
        >
          {label}
        </span>
      </EdgeLabelRenderer>
    </>
  )
}

function topologyFor(
  nodes: CoreResourceNode[],
  edges: ResourceRelationship[],
): string {
  return JSON.stringify({
    nodes: nodes.map((node) => [node.id, nodeHeight(node)]),
    edges: edges.map((edge) => [edge.id, edge.source, edge.target, edge.type]),
  })
}

function boundaryKey(mode: 'namespace' | 'cluster', label: string): string {
  return `${mode}:${label}`
}

function collapsedResourceIds(
  resources: CoreResourceNode[],
  mode: GraphViewMode,
  collapsed: ReadonlySet<string>,
): Set<string> {
  const ids = new Set<string>()
  if (mode !== 'namespace' && mode !== 'cluster') return ids
  for (const [label, nodes] of boundaryGroups(resources, mode)) {
    if (collapsed.has(boundaryKey(mode, label))) for (const node of nodes) ids.add(node.id)
  }
  return ids
}

function GraphCanvasInner({ theme }: { theme: 'dark' | 'light' }) {
  const graph = useWorkspaceStore(selectDisplayedGraph)
  const viewMode = useWorkspaceStore((state) => state.viewMode)
  const setViewMode = useWorkspaceStore((state) => state.setViewMode)
  const layoutResetSequence = useWorkspaceStore((state) => state.layoutResetSequence)
  const savedLayout = useWorkspaceStore((state) => state.layout)
  const saveLayout = useWorkspaceStore((state) => state.saveLayout)
  const selectedNodeId = useWorkspaceStore((state) => state.selectedNodeId)
  const selectedEdgeId = useWorkspaceStore((state) => state.selectedEdgeId)
  const selectNode = useWorkspaceStore((state) => state.selectNode)
  const nodesInitialized = useNodesInitialized()
  const selectionSequence = useWorkspaceStore((state) => state.selectionSequence)
  const selectEdge = useWorkspaceStore((state) => state.selectEdge)
  const clearSelection = useWorkspaceStore((state) => state.clearSelection)
  const reactFlow = useReactFlow<CanvasNode, CanvasEdge>()
  const [nodes, setNodes] = useState<CanvasResourceNode[]>([])
  const [expandedGroups, setExpandedGroups] = useState<ReadonlySet<string>>(new Set())
  const [layoutStatus, setLayoutStatus] = useState<LayoutStatus>('loading')
  const [layoutError, setLayoutError] = useState<string | null>(null)
  const [layoutNonce, setLayoutNonce] = useState(0)
  const [query, setQuery] = useState('')
  const blankProject = useWorkspaceStore((state) => state.files.length === 1 && isBlankYaml(state.source))
  const [highlightType, setHighlightType] = useState<RelationshipType | 'all'>('all')
  const [collapsedBoundaries, setCollapsedBoundaries] = useState<ReadonlySet<string>>(new Set())
  const viewGraph = useMemo(() => {
    const expanded = new Map(
      graph.nodes
        .filter((node) => node.kind === 'PodGroup' && expandedGroups.has(node.id))
        .map((node) => [node.id, node]),
    )
    const nodes = orderResourceNodes(graph.nodes.flatMap((node) => expanded.has(node.id) ? node.members ?? [] : [node]))
    const edges = graph.edges.flatMap((relationship) => {
      const targetGroup = expanded.get(relationship.target)
      if (targetGroup) {
        return (targetGroup.members ?? []).map((member) => ({
          ...relationship,
          id: `${relationship.id}::${member.id}`,
          target: member.id,
        }))
      }
      const sourceGroup = expanded.get(relationship.source)
      if (sourceGroup) {
        return (sourceGroup.members ?? []).map((member) => ({
          ...relationship,
          id: `${relationship.id}::${member.id}`,
          source: member.id,
        }))
      }
      return [relationship]
    })
    return filterGraphByView({ ...graph, nodes, edges }, viewMode, query)
  }, [graph, expandedGroups, viewMode, query])
  const graphRef = useRef(viewGraph)
  const savedLayoutRef = useRef(savedLayout)
  const nodesRef = useRef(nodes)
  const selectedNodeRef = useRef(selectedNodeId)
  const layoutVersionRef = useRef(0)
  const draggedSinceLayoutRef = useRef<ReadonlyMap<string, { x: number; y: number }>>(new Map())
  const previousResetSequenceRef = useRef(layoutResetSequence)
  const fullLayoutRef = useRef(true)
  const layoutIsAutomaticRef = useRef(true)
  const canvasRef = useRef<HTMLDivElement | null>(null)
  // Set once someone pans or zooms, so a resized canvas keeps their place instead of refitting.
  const keepViewportRef = useRef(false)
  const chosenInCanvasRef = useRef(false)
  // A resize during a layout waits for it, or the canvas would fit the diagram without its new resources.
  const layoutRunningRef = useRef(false)
  const resizedDuringLayoutRef = useRef(false)
  // The resource last chosen elsewhere on the page. It stays in view through resizes and layouts until someone moves the canvas.
  const revealedNodeRef = useRef<string | null>(null)
  const topologyKey = useMemo(
    () => topologyFor(viewGraph.nodes, viewGraph.edges),
    [viewGraph],
  )

  const minimapColors = theme === 'light' ? lightCategoryColors : categoryColors
  const labelOffsets = useMemo(() => edgeLabelOffsets(viewGraph.edges), [viewGraph.edges])
  const collapsedIds = useMemo(
    () => collapsedResourceIds(viewGraph.nodes, viewMode, collapsedBoundaries),
    [viewGraph.nodes, viewMode, collapsedBoundaries],
  )
  const edges = useMemo<CanvasEdge[]>(() => {
    const names = new Map(viewGraph.nodes.map((node) => [node.id, `${node.kind} ${node.name}`]))
    return viewGraph.edges.flatMap((relationship) => {
      if (collapsedIds.has(relationship.source) || collapsedIds.has(relationship.target)) return []
      return [{
        id: relationship.id,
        source: relationship.source,
        target: relationship.target,
        type: 'resource',
        data: { relationship, labelOffset: labelOffsets.get(relationship.id) ?? 0, highlightType: highlightType === 'all' ? undefined : highlightType },
        selected: relationship.id === selectedEdgeId,
        interactionWidth: 24,
        ariaLabel: `${names.get(relationship.source) ?? relationship.source} to ${names.get(relationship.target) ?? relationship.target}, ${relationship.type} relationship`,
        ariaRole: 'button',
        domAttributes: {
          tabIndex: 0,
          onKeyDown: (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              selectEdge(relationship.id)
            }
          },
        },
        markerEnd: {
          type: MarkerType.ArrowClosed,
          width: 14,
          height: 14,
          color:
            relationship.type === 'selector'
              ? theme === 'light' ? '#087788' : '#55c4d8'
              : theme === 'light' ? '#5f6875' : '#687180',
        },
      }]
    })
  }, [viewGraph, collapsedIds, selectedEdgeId, labelOffsets, selectEdge, theme, highlightType])

  useEffect(() => {
    graphRef.current = viewGraph
  }, [viewGraph])

  useEffect(() => {
    savedLayoutRef.current = savedLayout
  }, [savedLayout])

  useEffect(() => {
    nodesRef.current = nodes
  }, [nodes])

  useEffect(() => {
    selectedNodeRef.current = selectedNodeId
  }, [selectedNodeId])

  useEffect(() => {
    const state = useWorkspaceStore.getState()
    const visibleNodes = new Set(viewGraph.nodes.filter((node) => !collapsedIds.has(node.id)).map((node) => node.id))
    const selectedEdge = state.selectedEdgeId
      ? viewGraph.edges.find((edge) => edge.id === state.selectedEdgeId)
      : undefined
    if ((state.selectedNodeId && !visibleNodes.has(state.selectedNodeId)) ||
      (state.selectedEdgeId && (!selectedEdge || !visibleNodes.has(selectedEdge.source) || !visibleNodes.has(selectedEdge.target)))) {
      clearSelection()
    }
  }, [viewGraph, collapsedIds, clearSelection])

  const displayNodes = useMemo<CanvasNode[]>(() => {
    const resources = new Map(viewGraph.nodes.map((resource) => [resource.id, resource]))
    return nodes.flatMap((node) => {
      const resource = resources.get(node.id)
      if (!resource || collapsedIds.has(node.id)) return []
      const expanded = expandedGroups.has(resource.id)
      return [{
        ...node,
        ariaRole: resource.kind === 'PodGroup' ? 'group' : 'button',
        data: {
          resource,
          expanded,
          onToggleGroup: resource.kind === 'PodGroup'
            ? () => setExpandedGroups((current) => {
                const next = new Set(current)
                if (next.has(resource.id)) next.delete(resource.id)
                else next.add(resource.id)
                return next
              })
            : undefined,
        },
      }]
    })
  }, [viewGraph.nodes, nodes, expandedGroups, collapsedIds])

  const boundaries = useMemo<BoundaryProjection[]>(() => {
    if (viewMode !== 'namespace' && viewMode !== 'cluster') return []
    const positioned = new Map(nodes.map((node) => [node.id, node]))
    const result: BoundaryProjection[] = []
    for (const [label, members] of boundaryGroups(viewGraph.nodes, viewMode)) {
      const positions = members.flatMap((member) => {
        const positionedNode = positioned.get(member.id)
        return positionedNode ? [{ ...positionedNode.position, height: nodeHeight(member) }] : []
      })
      if (positions.length === 0) continue
      const minX = Math.min(...positions.map((position) => position.x))
      const minY = Math.min(...positions.map((position) => position.y))
      const maxX = Math.max(...positions.map((position) => position.x))
      const maxY = Math.max(...positions.map((position) => position.y + position.height))
      const key = boundaryKey(viewMode, label)
      result.push({
        id: `boundary-${label}`,
        position: { x: minX - 18, y: minY - 32 },
        width: maxX - minX + NODE_WIDTH + 36,
        height: maxY - minY + 48,
        data: {
          label,
          collapsed: collapsedBoundaries.has(key),
          onToggle: () => setCollapsedBoundaries((current) => {
            const next = new Set(current)
            if (next.has(key)) next.delete(key)
            else next.add(key)
            return next
          }),
        },
      })
    }
    return result
  }, [viewGraph.nodes, nodes, viewMode, collapsedBoundaries])

  useEffect(
    () =>
      useWorkspaceStore.subscribe((state, previous) => {
        if (
          state.selectedNodeId === previous.selectedNodeId &&
          state.revealRequest.sequence === previous.revealRequest.sequence
        ) {
          return
        }
        const nodeId = state.selectedNodeId
        setNodes((current) =>
          current.map((node) => ({ ...node, selected: node.id === nodeId })),
        )
      }),
    [],
  )

  /** Brings a resource chosen elsewhere on the page into view, at a size that can be read. */
  const revealNode = useCallback((nodeId: string) => {
    const node = reactFlow.getNode(nodeId)
    const canvas = canvasRef.current?.getBoundingClientRect()
    if (!node || !canvas) return
    const zoom = reactFlow.getZoom()
    const height = nodeHeight(node.data.resource)
    const start = reactFlow.flowToScreenPosition(node.position)
    const end = reactFlow.flowToScreenPosition({ x: node.position.x + NODE_WIDTH, y: node.position.y + height })
    const inView = start.x >= canvas.left && start.y >= canvas.top && end.x <= canvas.right && end.y <= canvas.bottom
    keepViewportRef.current = true
    if (inView && zoom >= READABLE_ZOOM) return
    const duration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 150
    void reactFlow.setCenter(node.position.x + NODE_WIDTH / 2, node.position.y + height / 2, {
      zoom: zoom >= READABLE_ZOOM ? zoom : REVEAL_ZOOM, duration,
    })
  }, [reactFlow])

  useEffect(() => {
    const resetLayout = previousResetSequenceRef.current !== layoutResetSequence
    if (resetLayout) {
      fullLayoutRef.current = true
      previousResetSequenceRef.current = layoutResetSequence
      draggedSinceLayoutRef.current = new Map()
    }

    const requestVersion = ++layoutVersionRef.current
    let cancelled = false
    let frame = 0
    const currentGraph = graphRef.current

    if (currentGraph.nodes.length === 0) {
      if (graph.nodes.length === 0) {
        fullLayoutRef.current = true
      }
      setLayoutError(null)
      setLayoutStatus('empty')
      return () => {
        cancelled = true
      }
    }

    const previousNodes = new Map(nodesRef.current.map((node) => [node.id, node.position]))
    const explicitLayout = fullLayoutRef.current && !layoutIsAutomaticRef.current
    const previousPositions = currentGraph.nodes.flatMap((resource) => {
      const position = explicitLayout ? undefined : savedLayoutRef.current[resource.id] ?? (resetLayout ? undefined : previousNodes.get(resource.id))
      return position ? [{ id: resource.id, position }] : []
    })
    const fullLayout = (fullLayoutRef.current || nodesRef.current.length === 0) && (explicitLayout || previousPositions.length === 0)
    const plan = planGraphLayout(previousPositions, currentGraph.nodes, fullLayout)
    if (!fullLayout && plan.newResourceIds.length === 0 && !resetLayout) {
      setNodes((current) => currentGraph.nodes.map((resource) => {
        const previousNode = current.find((node) => node.id === resource.id)
        return previousNode
          ? { ...previousNode, data: { ...previousNode.data, resource } }
          : { ...createNode(resource), position: plan.positions.get(resource.id)! }
      }))
      setLayoutStatus('ready')
      return () => {
        cancelled = true
      }
    }

    const newIds = new Set(plan.newResourceIds)
    const resourcesToLayout = fullLayout
      ? currentGraph.nodes
      : currentGraph.nodes.filter((resource) => newIds.has(resource.id))
    layoutRunningRef.current = true
    setLayoutStatus('loading')
    setLayoutError(null)
    const layoutJob = runLayout({
      nodes: resourcesToLayout,
      edges: currentGraph.edges.flatMap((relationship) => {
        if (!fullLayout && (!newIds.has(relationship.source) || !newIds.has(relationship.target))) return []
        return [{ id: relationship.id, source: relationship.source, target: relationship.target }]
      }),
    })

    layoutJob.promise
      .then(async (result) => {
        if (cancelled || requestVersion !== layoutVersionRef.current) return
        const positions = new Map(Object.entries(result))
        const nextY = fullLayout
          ? 0
          : currentGraph.nodes.reduce((maximum, resource) => {
              const position = plan.positions.get(resource.id)
              return position ? Math.max(maximum, position.y + nodeHeight(resource) + 48) : maximum
            }, 0)
        const laidOutNodes = currentGraph.nodes.map((resource) => {
          const preserved = plan.positions.get(resource.id)
          if (!fullLayout && preserved) {
            return {
              ...createNode(resource),
              position: preserved,
              selected: resource.id === selectedNodeRef.current,
            }
          }
          const position = positions.get(resource.id)
          if (typeof position?.x !== 'number' || typeof position.y !== 'number') {
            throw new Error(`ELK returned no position for ${resource.kind} ${resource.name}.`)
          }
          return {
            ...createNode(resource),
            position: { x: position.x, y: position.y + nextY },
            selected: resource.id === selectedNodeRef.current,
          }
        })
        // Large initial commits yield between frames to stay below the 100 ms task budget.
        const commitEnds = fullLayout ? initialLayoutCommitEnds(laidOutNodes.length) : []
        for (const end of commitEnds) {
          if (cancelled || requestVersion !== layoutVersionRef.current) return
          const chunk = applyDraggedPositions(laidOutNodes.slice(0, end), draggedSinceLayoutRef.current)
          startTransition(() => {
            setNodes(chunk)
            setLayoutStatus('ready')
          })
          await new Promise<void>((resolveFrame) => {
            window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolveFrame()))
          })
        }
        if (cancelled || requestVersion !== layoutVersionRef.current) return
        const committedNodes = applyDraggedPositions(laidOutNodes, draggedSinceLayoutRef.current)
        if (commitEnds.length === 0) {
          startTransition(() => {
            setNodes(committedNodes)
            setLayoutStatus('ready')
          })
        }
        saveLayout(
          mergeGraphLayouts(
            useWorkspaceStore.getState().layout,
            Object.fromEntries(committedNodes.map((node) => [node.id, { ...node.position }])),
          ),
          { automatic: layoutIsAutomaticRef.current },
        )
        layoutIsAutomaticRef.current = true
        fullLayoutRef.current = false
        if (fullLayout || resetLayout) {
          frame = window.requestAnimationFrame(() => {
            if (cancelled || requestVersion !== layoutVersionRef.current) return
            if (revealedNodeRef.current) {
              revealNode(revealedNodeRef.current)
              return
            }
            keepViewportRef.current = false
            const duration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 150
            void reactFlow.fitView({ padding: FIT_VIEW_PADDING, duration, maxZoom: 1.1 })
          })
        }
      })
      .catch((error: unknown) => {
        if (cancelled || requestVersion !== layoutVersionRef.current) return
        setLayoutError(
          error instanceof Error
            ? error.message
            : 'ELK could not calculate this graph layout.',
        )
        setLayoutStatus('error')
      })

    return () => {
      cancelled = true
      layoutJob.cancel()
      if (frame) window.cancelAnimationFrame(frame)
    }
  }, [topologyKey, layoutNonce, reactFlow, layoutResetSequence, saveLayout, graph.nodes.length, revealNode])

  const onNodesChange = useCallback((changes: NodeChangeset<CanvasNode>) => {
    setNodes((current) => changes.applyTo(current))
    // Finished moves only: a drop and an arrow-key press both report `dragging: false`.
    const moved = changes.getByType('position').flatMap((change) => (
      change.dragging === false && change.position ? [[change.id, { ...change.position }] as const] : []
    ))
    if (moved.length === 0) return
    draggedSinceLayoutRef.current = new Map([...draggedSinceLayoutRef.current, ...moved])
    saveLayout({ ...useWorkspaceStore.getState().layout, ...Object.fromEntries(moved) })
  }, [saveLayout])

  useEffect(() => {
    const chosenInCanvas = chosenInCanvasRef.current
    chosenInCanvasRef.current = false
    revealedNodeRef.current = chosenInCanvas ? null : selectedNodeId
    if (revealedNodeRef.current) revealNode(revealedNodeRef.current)
  }, [selectedNodeId, selectionSequence, revealNode])

  // A new project's nodes arrive after its layout, and React Flow fits them once by itself. Reveal after that.
  useEffect(() => {
    if (!nodesInitialized) return
    const frame = window.requestAnimationFrame(() => {
      if (revealedNodeRef.current) revealNode(revealedNodeRef.current)
    })
    return () => window.cancelAnimationFrame(frame)
  }, [nodesInitialized, revealNode])

  const keepPlace = useCallback(() => {
    keepViewportRef.current = true
    revealedNodeRef.current = null
  }, [])

  const handleFit = useCallback(() => {
    keepViewportRef.current = false
    revealedNodeRef.current = null
    const duration = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ? 0
      : 150
    void reactFlow.fitView({ padding: FIT_VIEW_PADDING, duration, maxZoom: 1.1 })
  }, [reactFlow])

  const fitAfterResize = useCallback(() => {
    if (revealedNodeRef.current) {
      revealNode(revealedNodeRef.current)
      return
    }
    if (keepViewportRef.current) return
    const duration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 150
    void reactFlow.fitView({ padding: FIT_VIEW_PADDING, duration, maxZoom: 1.1 })
  }, [reactFlow, revealNode])

  useEffect(() => {
    if (layoutStatus === 'loading') return
    layoutRunningRef.current = false
    if (!resizedDuringLayoutRef.current) return
    const frame = window.requestAnimationFrame(() => {
      resizedDuringLayoutRef.current = false
      fitAfterResize()
    })
    return () => window.cancelAnimationFrame(frame)
  }, [layoutStatus, fitAfterResize])

  useEffect(() => {
    const element = canvasRef.current
    if (!element) return
    let frame = 0
    const observer = new ResizeObserver(() => {
      window.cancelAnimationFrame(frame)
      frame = window.requestAnimationFrame(() => {
        if (layoutRunningRef.current) resizedDuringLayoutRef.current = true
        else fitAfterResize()
      })
    })
    observer.observe(element)
    return () => {
      observer.disconnect()
      window.cancelAnimationFrame(frame)
    }
  }, [fitAfterResize])

  return (
    <section className="graph-panel" aria-label="Architecture graph">
      <div className="graph-heading">
        <div>
          <span className="eyebrow">Architecture Studio</span>
          <h1>Resource architecture</h1>
        </div>
        <div className="graph-heading-actions">
          <span className="graph-source-label">Derived from local YAML</span>
          <div className="graph-view-controls">
            <label>
              <span className="visually-hidden">Graph view</span>
              <select value={viewMode} onChange={(event) => setViewMode(event.target.value as GraphViewMode)} aria-label="Graph view">
                {GRAPH_VIEW_MODES.map((mode) => <option key={mode.id} value={mode.id}>{mode.label}</option>)}
              </select>
            </label>
            <label>
              <span className="visually-hidden">Filter graph resources</span>
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Filter resources" aria-label="Filter graph resources" />
            </label>
            <label>
              <span className="visually-hidden">Highlight relationship type</span>
              <select value={highlightType} onChange={(event) => setHighlightType(event.target.value as RelationshipType | 'all')} aria-label="Highlight relationship type">
                <option value="all">All relationships</option>
                {(['explicit', 'selector', 'inferred', 'unresolved', 'observed'] as const).map((type) => (
                  <option key={type} value={type}>{type}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="graph-controls">
            <button
              className="button secondary compact-button"
              type="button"
              onClick={handleFit}
            >
              <Maximize2 size={14} aria-hidden="true" />
              Fit view
            </button>
            <button
              className="button secondary compact-button"
              type="button"
              onClick={() => {
                fullLayoutRef.current = true
                revealedNodeRef.current = null
                layoutIsAutomaticRef.current = false
                draggedSinceLayoutRef.current = new Map()
                setLayoutNonce((value) => value + 1)
              }}
              disabled={graph.nodes.length === 0}
            >
              <Workflow size={14} aria-hidden="true" />
              Auto layout
            </button>
          </div>
        </div>
      </div>
      <div
        className="graph-canvas"
        ref={canvasRef}
        onPointerDownCapture={(event) => { if (isInMinimap(event.target)) keepPlace() }}
        onWheelCapture={(event) => { if (isInMinimap(event.target)) keepPlace() }}
      >
        <ReactFlow<CanvasNode, CanvasEdge>
          // React Flow reserves Space for panning and cancels it page-wide, even while typing in the editor.
          panActivationKeyCode={null}
          nodes={displayNodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={onNodesChange}
          onMoveStart={(event) => {
            // Moves made by code arrive without an event.
            if (event) keepPlace()
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return
            const nodeElement = event.target instanceof HTMLElement
              ? event.target.closest('.react-flow__node')
              : null
            const nodeId = nodeElement?.getAttribute('data-id')
            if (nodeId) {
              event.preventDefault()
              chosenInCanvasRef.current = true
              selectNode(nodeId)
            }
          }}
          onNodeClick={(event, node) => {
            if (event.ctrlKey || event.metaKey) return
            chosenInCanvasRef.current = true
            selectNode(node.id)
          }}
          onEdgeClick={(_, edge) => selectEdge(edge.id)}
          onPaneClick={clearSelection}
          nodesConnectable={false}
          multiSelectionKeyCode={['Meta', 'Control']}
          selectionKeyCode="Shift"
          selectionOnDrag={false}
          deleteKeyCode={null}
          minZoom={0.2}
          maxZoom={1.8}
          fitView
          forceColorMode={theme}
          proOptions={{ hideAttribution: false }}
        >
          <Background
            variant={BackgroundVariant.Dots}
            gap={20}
            size={1}
            className="graph-background"
          />
          <ViewportPortal>
            {boundaries.map((boundary) => (
              <div
                key={boundary.id}
                className="namespace-boundary-node"
                style={{
                  transform: `translate(${boundary.position.x}px, ${boundary.position.y}px)`,
                  width: boundary.width,
                  height: boundary.height,
                }}
              >
                <NamespaceBoundaryView data={boundary.data} />
              </div>
            ))}
          </ViewportPortal>
          <Panel position="bottom-left" className="graph-legend">
            <span><i className="legend-node declared" />Declared</span>
            <span><i className="legend-node expected" />Expected</span>
            {relationshipTypes(viewGraph.edges).map((type) => (
              <span key={type}><i className={`legend-edge ${type}`} />{type} relationship</span>
            ))}
            <span className="legend-hint">Shift-drag or Ctrl/Cmd-click to multi-select</span>
          </Panel>
          <MiniMap<CanvasNode>
            className="graph-minimap"
            pannable
            zoomable
            nodeColor={(node) => minimapColors[node.data.resource.category]}
            nodeStrokeWidth={0}
            maskColor="var(--minimap-mask)"
            bgColor="var(--minimap-background)"
          />
        </ReactFlow>

        {layoutStatus === 'loading' && (
          <div className="graph-state" role="status">
            Calculating architecture layout…
          </div>
        )}
        {layoutStatus === 'empty' && (
          <div className="graph-state explicit-state">
            <Network size={24} aria-hidden="true" />
            <strong>{graph.nodes.length > 0 ? 'No resources match this view or filter' : 'No resources to display'}</strong>
            {graph.nodes.length > 0 ? (
              <>
                <span>Clear the filter or choose another view.</span>
                <button className="button secondary" type="button" onClick={() => { setQuery(''); setViewMode('application') }}>
                  Show all resources
                </button>
              </>
            ) : (
              <>
                <span>{blankProject
                  ? 'Write YAML in the editor, import your files, or start from a working example.'
                  : 'Add valid Kubernetes YAML to build the architecture.'}</span>
                {blankProject && (
                  <button className="button primary" type="button" onClick={() => useWorkspaceStore.getState().setSource(DEFAULT_SOURCE)}>
                    Start with an example
                  </button>
                )}
              </>
            )}
          </div>
        )}
        {layoutStatus === 'error' && (
          <div className="graph-state explicit-state error-state" role="alert">
            <CircleHelp size={24} aria-hidden="true" />
            <strong>Automatic layout failed</strong>
            <span>{layoutError}</span>
            <button
              className="button secondary"
              type="button"
              onClick={() => {
                fullLayoutRef.current = true
                revealedNodeRef.current = null
                layoutIsAutomaticRef.current = false
                draggedSinceLayoutRef.current = new Map()
                setLayoutNonce((value) => value + 1)
              }}
            >
              Retry layout
            </button>
          </div>
        )}
      </div>
    </section>
  )
}

export function GraphCanvas({ theme }: { theme: 'dark' | 'light' }) {
  return (
    <ReactFlowProvider>
      <GraphCanvasInner theme={theme} />
    </ReactFlowProvider>
  )
}
