// SPDX-License-Identifier: AGPL-3.0-only
import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Background,
  BackgroundVariant,
  MarkerType,
  MiniMap,
  NodeChangeset,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  useNodesInitialized,
  useReactFlow,
  ViewportPortal,
} from '@xyflow/react'
import { runLayout } from '../workers/layoutClient'
import { CircleHelp, Network } from 'lucide-react'
import type {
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
  edgeLabelSlots,
  initialLayoutCommitEnds,
  mergeGraphLayouts,
  orderResourceNodes,
  planGraphLayout,
  rememberByObject,
} from './graphUtils'
import { boundaryGroups, filterGraphByView } from './graphViews'
import type { GraphViewMode } from './graphViews'
import { NODE_WIDTH, nodeHeight } from './layoutModel'
import { CanvasAtmosphere } from './CanvasAtmosphere'
import { FilmPlate } from './FilmPlate'
import { isLaidOut } from './graphArrivals'
import { useArrivals } from './useGraphArrivals'
import { GraphLegend } from './GraphLegend'
import { CanvasControls, GraphToolbar } from './GraphToolbar'
import { categoryColors } from './resourceCategories'
import { ResourceEdgeView } from './ResourceEdgeView'
import type { CanvasEdge } from './ResourceEdgeView'
import { ResourceNodeView } from './ResourceNodeView'
import type { CanvasNode } from './ResourceNodeView'
import { EditorPlacementSwitch } from './WorkbenchSplit'
import { kindLabel } from './resourceLabels'
import '@xyflow/react/dist/style.css'

// Room at the bottom for the legend and controls that float over the canvas.
const FIT_VIEW_PADDING = { top: 24, right: 24, bottom: 64, left: 24 }
const MAX_FIT_ZOOM = 1.1
// Space under existing resources for ones that arrive later. Matches the distance between layers in layoutEngine.ts.
const NEW_ROW_GAP = 76
// Below this zoom, resource names are too small to read.
const READABLE_ZOOM = 0.6
const REVEAL_ZOOM = 0.9

/** The minimap moves the canvas without a move event, so it is recognised by where the input lands. */
function isInMinimap(target: EventTarget): boolean {
  return target instanceof Element && target.closest('.graph-minimap') !== null
}

// One fixed function per theme: a new one on each render would redraw every dot of the minimap.
const minimapNodeColor = {
  dark: (node: CanvasNode) => categoryColors.dark[node.data.resource.category],
  light: (node: CanvasNode) => categoryColors.light[node.data.resource.category],
}

const nodeTypes = { resource: ResourceNodeView }
const edgeTypes = { resource: ResourceEdgeView }
interface NamespaceBoundaryData extends Record<string, unknown> {
  label: string
  collapsed: boolean
  onToggle: () => void
}

interface BoundaryProjection {
  id: string
  position: { x: number; y: number }
  width: number
  height: number
  data: NamespaceBoundaryData
}
type LayoutStatus = 'loading' | 'ready' | 'empty' | 'error'

function createNode(resource: CoreResourceNode): CanvasNode {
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

interface GraphCanvasProps {
  theme: 'dark' | 'light'
  /** Shown only where the YAML editor shares the page with the diagram. */
  placementSwitch?: boolean
  onBrowseExamples?: () => void
}

function motionDuration(): number {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 150
}

function GraphCanvasInner({ theme, placementSwitch = false, onBrowseExamples }: GraphCanvasProps) {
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
  const [nodes, setNodes] = useState<CanvasNode[]>([])
  const [expandedGroups, setExpandedGroups] = useState<ReadonlySet<string>>(new Set())
  const [layoutStatus, setLayoutStatus] = useState<LayoutStatus>('loading')
  const [layoutError, setLayoutError] = useState<string | null>(null)
  const [layoutNonce, setLayoutNonce] = useState(0)
  const [query, setQuery] = useState('')
  const blankProject = useWorkspaceStore((state) => state.files.length === 1 && isBlankYaml(state.source))
  // A new project or import has no analysis until its YAML has been read.
  const analyzing = useWorkspaceStore((state) => state.currentAnalysis === null)
  const [highlightType, setHighlightType] = useState<RelationshipType | 'all'>('all')
  const [collapsedBoundaries, setCollapsedBoundaries] = useState<ReadonlySet<string>>(new Set())
  const projectId = useWorkspaceStore((state) => state.projectId)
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
  // The status still says ready while the first render of an edit waits for its layout, so the cards are checked too.
  const isDrawn = useMemo(() => layoutStatus === 'ready' && isLaidOut(viewGraph, nodes), [layoutStatus, viewGraph, nodes])
  const arriving = useArrivals(
    graph,
    projectId,
    JSON.stringify([viewMode, query, [...expandedGroups], [...collapsedBoundaries]]),
    isDrawn,
  )
  const graphRef = useRef(viewGraph)
  const savedLayoutRef = useRef(savedLayout)
  const nodesRef = useRef(nodes)
  const selectedNodeRef = useRef(selectedNodeId)
  const layoutVersionRef = useRef(0)
  const draggedSinceLayoutRef = useRef<ReadonlyMap<string, { x: number; y: number }>>(new Map())
  const previousResetSequenceRef = useRef(layoutResetSequence)
  const fullLayoutRef = useRef(true)
  const layoutIsAutomaticRef = useRef(true)
  // A new layout is fitted once its cards are drawn, also when a filter or an edit came in between.
  const fitPendingRef = useRef(false)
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

  // The layout status is one step behind, so it cannot tell an empty project from one still being read.
  const nothingToShow = !analyzing && viewGraph.nodes.length === 0
  const labelSlots = useMemo(() => edgeLabelSlots(viewGraph.edges), [viewGraph.edges])
  const collapsedIds = useMemo(
    () => collapsedResourceIds(viewGraph.nodes, viewMode, collapsedBoundaries),
    [viewGraph.nodes, viewMode, collapsedBoundaries],
  )
  const edges = useMemo<CanvasEdge[]>(() => {
    const names = new Map(viewGraph.nodes.map((node) => [node.id, `${kindLabel(node)} ${node.missing?.name ?? node.name}`]))
    return viewGraph.edges.flatMap((relationship) => {
      if (collapsedIds.has(relationship.source) || collapsedIds.has(relationship.target)) return []
      return [{
        id: relationship.id,
        source: relationship.source,
        target: relationship.target,
        type: 'resource',
        data: { relationship, labelSlot: labelSlots.get(relationship.id), highlightType: highlightType === 'all' ? undefined : highlightType, arrival: arriving.edges.get(relationship.id) },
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
          // The same tokens as the line, so both themes follow without being told.
          color: relationship.type === 'selector' ? 'var(--selector-color)' : 'var(--muted)',
        },
      }]
    })
  }, [viewGraph, collapsedIds, selectedEdgeId, labelSlots, selectEdge, highlightType, arriving])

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

  // Remembers its results, so a card that did not change keeps its object and is not drawn again.
  const toDisplayNode = useMemo(() => {
    const resources = new Map(viewGraph.nodes.map((resource) => [resource.id, resource]))
    return rememberByObject((node: CanvasNode): CanvasNode | undefined => {
      const resource = resources.get(node.id)
      if (!resource) return undefined
      const expanded = expandedGroups.has(resource.id)
      return {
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
      }
    })
  }, [viewGraph.nodes, expandedGroups])

  const displayNodes = useMemo(() => nodes.flatMap((node) => {
    const displayNode = collapsedIds.has(node.id) ? undefined : toDisplayNode(node)
    if (!displayNode) return []
    const order = arriving.nodes.get(node.id)
    // Set on React Flow's wrapper, so a card that is not arriving keeps its object and is not drawn again.
    return order === undefined
      ? [displayNode]
      : [{ ...displayNode, className: 'arriving', style: { ...displayNode.style, '--order': order } }]
  }), [nodes, collapsedIds, toDisplayNode, arriving])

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
          current.map((node) => {
            const selected = node.id === nodeId
            return Boolean(node.selected) === selected ? node : { ...node, selected }
          }),
        )
      }),
    [],
  )

  const fitDiagram = useCallback(() => {
    void reactFlow.fitView({ padding: FIT_VIEW_PADDING, duration: motionDuration(), maxZoom: MAX_FIT_ZOOM })
  }, [reactFlow])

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
    void reactFlow.setCenter(node.position.x + NODE_WIDTH / 2, node.position.y + height / 2, {
      zoom: zoom >= READABLE_ZOOM ? zoom : REVEAL_ZOOM, duration: motionDuration(),
    })
  }, [reactFlow])

  useEffect(() => {
    const resetLayout = previousResetSequenceRef.current !== layoutResetSequence
    if (resetLayout) {
      fullLayoutRef.current = true
      fitPendingRef.current = true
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
    // Until a full layout is done, what is still on the canvas belongs to the files before the import.
    const previousPositions = currentGraph.nodes.flatMap((resource) => {
      const position = explicitLayout ? undefined : savedLayoutRef.current[resource.id] ?? (fullLayoutRef.current ? undefined : previousNodes.get(resource.id))
      return position ? [{ id: resource.id, position }] : []
    })
    const fullLayout = (fullLayoutRef.current || nodesRef.current.length === 0) && (explicitLayout || previousPositions.length === 0)
    const plan = planGraphLayout(previousPositions, currentGraph.nodes, fullLayout)
    if (fullLayout) fitPendingRef.current = true
    const fitWhenDrawn = () => {
      if (!fitPendingRef.current) return
      frame = window.requestAnimationFrame(() => {
        if (cancelled || requestVersion !== layoutVersionRef.current) return
        fitPendingRef.current = false
        if (revealedNodeRef.current) {
          revealNode(revealedNodeRef.current)
          return
        }
        keepViewportRef.current = false
        fitDiagram()
      })
    }
    if (!fullLayout && plan.newResourceIds.length === 0 && !resetLayout) {
      // After an undone import the saved places count, not the ones still on the canvas.
      const usesSavedPlaces = fullLayoutRef.current
      fullLayoutRef.current = false
      setNodes((current) => currentGraph.nodes.map((resource) => {
        const previousNode = current.find((node) => node.id === resource.id)
        return previousNode
          ? {
              ...previousNode,
              position: usesSavedPlaces ? plan.positions.get(resource.id)! : previousNode.position,
              data: { ...previousNode.data, resource },
            }
          : {
              ...createNode(resource),
              position: plan.positions.get(resource.id)!,
              selected: resource.id === selectedNodeRef.current,
            }
      }))
      setLayoutStatus('ready')
      fitWhenDrawn()
      return () => {
        cancelled = true
        if (frame) window.cancelAnimationFrame(frame)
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
              return position ? Math.max(maximum, position.y + nodeHeight(resource) + NEW_ROW_GAP) : maximum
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
        const positionedNodes = applyDraggedPositions(laidOutNodes, draggedSinceLayoutRef.current)
        // Saved before the cards are drawn, so a filter or an edit in between finds a place for every one of them.
        saveLayout(
          mergeGraphLayouts(
            useWorkspaceStore.getState().layout,
            Object.fromEntries(positionedNodes.map((node) => [node.id, { ...node.position }])),
          ),
          { automatic: layoutIsAutomaticRef.current },
        )
        layoutIsAutomaticRef.current = true
        fullLayoutRef.current = false
        // Large initial commits yield between frames to stay below the 100 ms task budget.
        // Each commit only adds cards: replacing the earlier ones would make React Flow measure them again.
        const commitEnds = fullLayout ? initialLayoutCommitEnds(laidOutNodes.length) : []
        for (const [index, end] of commitEnds.entries()) {
          if (cancelled || requestVersion !== layoutVersionRef.current) return
          const added = positionedNodes.slice(commitEnds[index - 1] ?? 0, end)
            .map((node) => ({ ...node, selected: node.id === selectedNodeRef.current }))
          startTransition(() => {
            setNodes((current) => index === 0 ? added : [...current, ...added])
            setLayoutStatus('ready')
          })
          await new Promise<void>((resolveFrame) => {
            window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolveFrame()))
          })
        }
        if (cancelled || requestVersion !== layoutVersionRef.current) return
        if (commitEnds.length === 0) {
          startTransition(() => {
            setNodes(positionedNodes)
            setLayoutStatus('ready')
          })
        }
        fitWhenDrawn()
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
  }, [topologyKey, layoutNonce, fitDiagram, layoutResetSequence, saveLayout, graph.nodes.length, revealNode])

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
    fitDiagram()
  }, [fitDiagram])

  const zoomBy = useCallback((zoom: 'zoomIn' | 'zoomOut') => {
    keepPlace()
    void reactFlow[zoom]({ duration: motionDuration() })
  }, [keepPlace, reactFlow])

  const arrangeAgain = useCallback(() => {
    fullLayoutRef.current = true
    revealedNodeRef.current = null
    layoutIsAutomaticRef.current = false
    draggedSinceLayoutRef.current = new Map()
    setLayoutNonce((value) => value + 1)
  }, [])

  const fitAfterResize = useCallback(() => {
    if (revealedNodeRef.current) {
      revealNode(revealedNodeRef.current)
      return
    }
    if (keepViewportRef.current) return
    fitDiagram()
  }, [fitDiagram, revealNode])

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
      <GraphToolbar
        viewMode={viewMode}
        onViewMode={setViewMode}
        query={query}
        onQuery={setQuery}
        highlightType={highlightType}
        onHighlightType={setHighlightType}
      >
        {placementSwitch && <EditorPlacementSwitch />}
      </GraphToolbar>
      <div
        className="graph-canvas"
        ref={canvasRef}
        onPointerDownCapture={(event) => { if (isInMinimap(event.target)) keepPlace() }}
        onWheelCapture={(event) => { if (isInMinimap(event.target)) keepPlace() }}
      >
        <CanvasAtmosphere />
        <ReactFlow<CanvasNode, CanvasEdge>
          // React Flow reserves Space for panning and cancels it page-wide, even while typing in the editor.
          panActivationKeyCode={null}
          attributionPosition="bottom-center"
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
            <GraphLegend graph={viewGraph} />
          </Panel>
          <Panel position="bottom-right" className="canvas-controls-panel">
            <CanvasControls
              onZoomIn={() => zoomBy('zoomIn')}
              onZoomOut={() => zoomBy('zoomOut')}
              onFit={handleFit}
              onAutoLayout={arrangeAgain}
              canLayout={graph.nodes.length > 0}
            />
          </Panel>
          <MiniMap<CanvasNode>
            className="graph-minimap"
            position="top-right"
            pannable
            zoomable
            nodeColor={minimapNodeColor[theme]}
            nodeStrokeWidth={0}
            maskColor="var(--minimap-mask)"
            // The frame is glass, drawn by the stylesheet.
            bgColor="transparent"
          />
        </ReactFlow>

        {(layoutStatus === 'loading' || (layoutStatus === 'empty' && !nothingToShow)) && (
          <div className="graph-state" role="status">
            {analyzing ? 'Reading your YAML…' : 'Calculating architecture layout…'}
          </div>
        )}
        {layoutStatus === 'empty' && nothingToShow && (
          <div className="graph-state explicit-state">
            {graph.nodes.length === 0 && <FilmPlate still="journey-000" />}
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
                  <div className="explicit-state-actions">
                    <button className="button primary" type="button" onClick={() => useWorkspaceStore.getState().setSource(DEFAULT_SOURCE)}>
                      Start with an example
                    </button>
                    {onBrowseExamples && (
                      <button className="button secondary" type="button" onClick={onBrowseExamples}>Browse examples</button>
                    )}
                  </div>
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
            <button className="button secondary" type="button" onClick={arrangeAgain}>
              Retry layout
            </button>
          </div>
        )}
      </div>
    </section>
  )
}

export function GraphCanvas(props: GraphCanvasProps) {
  return (
    <ReactFlowProvider>
      <GraphCanvasInner {...props} />
    </ReactFlowProvider>
  )
}
