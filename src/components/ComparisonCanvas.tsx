// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { CSSProperties } from 'react'
import { Background, BackgroundVariant, MarkerType, MiniMap, ReactFlow } from '@xyflow/react'
import type { Edge, Node, NodeProps, ReactFlowInstance } from '@xyflow/react'
import { NODE_WIDTH, nodeHeight } from './layoutModel'
import { ResourceCard } from './ResourceCard'
import { ComparisonEdgeView } from './ComparisonEdgeView'
import type { ComparisonEdge } from './ComparisonEdgeView'
import { arrivals } from './graphArrivals'
import { MINIMAP_MIN_CARDS, edgeLabelSlots } from './graphUtils'
import { useExpiry } from './useGraphArrivals'
import { useStaticLayout } from './useStaticLayout'
import { useWorkspaceStore } from '../store/workspace'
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
const edgeTypes = { comparison: ComparisonEdgeView }

type Relationship = RenderComparison['edges'][number] & { label?: string }

/** The words a link shows: the caller's label, else the relationship's own label, else its type. */
const linkText = ({ relationship, label }: Relationship) => label ?? relationship.label ?? relationship.type

type Item = RenderComparison['nodes'][number] & { note?: string }

// What has already risen or sunk in each comparison, kept while the page is away.
const playedByComparison = new Map<string, ReadonlySet<string>>()

const changedPairs = (items: Item[]) => items
  .filter(({ status }) => status === 'added' || status === 'removed')
  .map(({ status, resource }) => `${status}:${resource.id}`)

/**
 * The added cards that should rise and the removed ones that should sink. Each plays once, when it first appears in
 * the comparison, however often the result is worked out again.
 */
function useResultMotion(comparison: string, items: Item[], isPlaced: boolean) {
  const [state, setState] = useState<{ items: Item[] | null; batches: ReadonlyArray<ReadonlyMap<string, number>> }>(
    { items: null, batches: [] },
  )
  if (isPlaced && state.items !== items) {
    const pairs = changedPairs(items)
    const present = new Set(pairs)
    const added = arrivals(playedByComparison.get(comparison) ?? null, pairs)
    const kept = state.batches.map((batch) => [...batch.keys()].every((pair) => present.has(pair))
      ? batch
      : new Map([...batch].filter(([pair]) => present.has(pair))))
    setState({ items, batches: [...kept, added].filter((batch) => batch.size > 0) })
  }

  useEffect(() => {
    if (state.items) playedByComparison.set(comparison, new Set(changedPairs(state.items)))
  }, [comparison, state.items])

  const end = useCallback((batch: ReadonlyMap<string, number>) => {
    setState((latest) => ({ ...latest, batches: latest.batches.filter((other) => other !== batch) }))
  }, [])
  useExpiry(state.batches, true, end)

  return useMemo(() => {
    const playing = state.batches.flatMap((batch) => [...batch])
    const orderOf = (status: RenderNodeStatus) => new Map(playing
      .filter(([pair]) => pair.startsWith(`${status}:`))
      .map(([pair, order]) => [pair.slice(status.length + 1), order]))
    return { added: orderOf('added'), removed: orderOf('removed') }
  }, [state.batches])
}

const NO_FOCUS: readonly string[] = []

export function ComparisonCanvas({ nodes: items, edges: relationships, theme, label, focus = NO_FOCUS }: {
  nodes: Array<RenderComparison['nodes'][number] & { note?: string }>
  edges: Array<RenderComparison['edges'][number] & { label?: string }>
  theme: 'dark' | 'light'
  label: string
  /** Cards the reader is looking at; the rest are dimmed. Empty means nothing is singled out. */
  focus?: readonly string[]
}) {
  const [flow, setFlow] = useState<ReactFlowInstance<DiffNode, Edge> | null>(null)
  const resources = useMemo(() => items.map(({ resource }) => resource), [items])
  const links = useMemo(() => relationships.map(({ relationship }) => relationship), [relationships])
  const positions = useStaticLayout(resources, links)
  const projectId = useWorkspaceStore((state) => state.projectId)
  const motion = useResultMotion(`${projectId}:${label}`, items, positions !== null && items.every(({ resource }) => positions[resource.id]))

  // The layout arrives after the first paint, so fit again once the nodes are in place.
  useEffect(() => {
    if (!flow) return
    const frame = requestAnimationFrame(() => void flow.fitView())
    return () => cancelAnimationFrame(frame)
  }, [flow, positions])

  // Focus only changes classes, so it never triggers a new layout, fit or arrival.
  const focused = useMemo(() => new Set(focus), [focus])
  const hasFocus = focused.size > 0

  const nodes = useMemo<DiffNode[]>(() => items.map(({ resource, status, note }) => {
    const className = [
      motion.added.has(resource.id) && 'arriving',
      motion.removed.has(resource.id) && 'leaving',
      focused.has(resource.id) && 'in-focus',
    ].filter(Boolean).join(' ')
    return {
      id: resource.id,
      type: 'render-diff',
      position: positions?.[resource.id] ?? { x: 0, y: 0 },
      hidden: !positions?.[resource.id],
      data: { resource, status, note },
      width: NODE_WIDTH,
      height: nodeHeight(resource),
      style: motion.added.has(resource.id)
        ? { width: NODE_WIDTH, height: nodeHeight(resource), '--order': motion.added.get(resource.id) } as CSSProperties
        : { width: NODE_WIDTH, height: nodeHeight(resource) },
      draggable: false,
      connectable: false,
      ...(className && { className }),
    }
  }), [items, positions, motion, focused])
  // Links that share a source and a label say it once, so the slots depend on the relationships alone.
  const labelSlots = useMemo(() => edgeLabelSlots(relationships.map((item) => ({ ...item.relationship, label: linkText(item) }))), [relationships])
  const edges = useMemo<ComparisonEdge[]>(() => relationships.map((item) => {
    const { relationship, status } = item
    const text = linkText(item)
    const bothFocused = focused.has(relationship.source) && focused.has(relationship.target)
    return {
      id: relationship.id,
      type: 'comparison',
      source: relationship.source,
      target: relationship.target,
      ariaLabel: `${text}, ${status}`,
      data: { label: text, status, labelSlot: labelSlots.get(relationship.id), inFocus: bothFocused },
      className: `render-diff-edge ${status}${bothFocused ? ' in-focus' : ''}`,
      markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: edgeColors[status] },
    }
  }), [relationships, focused, labelSlots])

  return (
    <div className={`render-diff-canvas ${theme}${hasFocus ? ' has-focus' : ''}`} role="group" aria-label={label}>
      <ReactFlow
        // React Flow reserves Space for panning and cancels it page-wide, even while typing in the editor.
        panActivationKeyCode={null}
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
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
        {nodes.length >= MINIMAP_MIN_CARDS && <MiniMap pannable zoomable />}
      </ReactFlow>
    </div>
  )
}
