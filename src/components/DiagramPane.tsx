// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { ChevronRight, LayoutGrid } from 'lucide-react'
import type { ResourceGraph } from '../core'
import { selectDisplayedGraph, useWorkspaceStore } from '../store/workspace'
import { CanvasAtmosphere } from './CanvasAtmosphere'
import { GraphCanvas } from './GraphCanvas'
import { ProjectMapView } from './ProjectMapView'
import { graphOfPlace, hasProjectMap } from './diagramScope'
import type { DiagramScope } from './diagramScope'
import { EditorPlacementSwitch } from './WorkbenchSplit'

const MAP: DiagramScope = { kind: 'map' }
const ALL: DiagramScope = { kind: 'all' }

interface ScopeState {
  /** The project and variant this state belongs to; a change of either starts again at the map. */
  key: string
  scope: DiagramScope
  /** The selection sequence already acted on. */
  sequence: number
  /** The last change went back to the map, so the map plays its return motion. */
  returning: boolean
}

function scopeKeyOf(scope: DiagramScope): string {
  return scope.kind === 'place' ? `place:${scope.namespace}` : scope.kind
}

function isShown(scope: DiagramScope, graph: ResourceGraph, nodeId: string): boolean {
  if (scope.kind === 'all') return true
  if (scope.kind === 'map') return false
  return graphOfPlace(graph, scope.namespace).nodes.some((candidate) => candidate.id === nodeId)
}

/** Brings the scope in line with the store: a new selection opens its place, a vanished place returns to the map. */
function reconcile(
  state: ScopeState,
  key: string,
  graph: ResourceGraph,
  selectedNodeId: string | null,
  selectionSequence: number,
  mapAvailable: boolean,
): ScopeState {
  let next = state.key === key ? state : { key, scope: MAP, sequence: selectionSequence, returning: false }
  if (next.sequence !== selectionSequence) {
    next = { ...next, sequence: selectionSequence }
    const node = graph.nodes.find((candidate) => candidate.id === selectedNodeId)
    if (mapAvailable && node && !isShown(next.scope, graph, node.id)) {
      next = { ...next, scope: { kind: 'place', namespace: node.namespace }, returning: false }
    }
  }
  if (next.scope.kind === 'place') {
    const namespace = next.scope.namespace
    if (!graph.nodes.some((candidate) => candidate.namespace === namespace)) {
      next = { ...next, scope: MAP, returning: false }
    }
  }
  return next
}

/** Where a person came from when the map is shown again: a place, everything, or nowhere in particular. */
type ReturnOrigin = { kind: 'place'; namespace: string } | { kind: 'all' }

/** The slab of a namespace. Compared as data, not in a selector, because a namespace is text from the user's file. */
function slabOf(root: HTMLElement, namespace: string): HTMLElement | undefined {
  return Array.from(root.querySelectorAll<HTMLElement>('[data-namespace]'))
    .find((element) => element.dataset.namespace === namespace)
}

function ScopeTrail({ scope, onBack, backRef }: {
  scope: DiagramScope
  onBack: () => void
  backRef: RefObject<HTMLButtonElement | null>
}) {
  const label = scope.kind === 'place' ? (scope.namespace || 'Cluster scoped') : 'Everything'
  return (
    <nav className="scope-trail" aria-label="Diagram">
      <button ref={backRef} type="button" className="scope-trail-back" onClick={onBack}>
        <LayoutGrid size={14} aria-hidden="true" />
        Project map
      </button>
      <ChevronRight size={14} aria-hidden="true" />
      <h1 className="scope-trail-title" title={label}>{label}</h1>
    </nav>
  )
}

export function DiagramPane({ theme, onBrowseExamples }: { theme: 'dark' | 'light'; onBrowseExamples: () => void }) {
  const graph = useWorkspaceStore(selectDisplayedGraph)
  const projectId = useWorkspaceStore((state) => state.projectId)
  const variantId = useWorkspaceStore((state) => state.activeVariantId)
  const selectedNodeId = useWorkspaceStore((state) => state.selectedNodeId)
  const selectionSequence = useWorkspaceStore((state) => state.selectionSequence)
  const key = `${projectId}/${variantId}`
  const [stored, setStored] = useState<ScopeState>(() => ({ key, scope: MAP, sequence: selectionSequence, returning: false }))
  const mapAvailable = hasProjectMap(graph)
  const state = reconcile(stored, key, graph, selectedNodeId, selectionSequence, mapAvailable)
  if (state !== stored) setStored(state)

  const wrapperRef = useRef<HTMLDivElement>(null)
  const trailBackRef = useRef<HTMLButtonElement>(null)
  // Set by a press that opens a place or everything, so focus moves into the trail only for that press.
  const focusTrail = useRef(false)
  // Where the person came from, so focus returns to the same control after going back to the map.
  const returnFrom = useRef<ReturnOrigin | null>(null)
  const scope = state.scope
  const scopeKey = scopeKeyOf(scope)

  useEffect(() => {
    if (scopeKey !== 'map' && focusTrail.current) {
      focusTrail.current = false
      trailBackRef.current?.focus()
    }
  }, [scopeKey])

  useEffect(() => {
    const origin = returnFrom.current
    if (scopeKey !== 'map' || origin === null) return
    returnFrom.current = null
    const wrapper = wrapperRef.current
    if (!wrapper) return
    const slab = origin.kind === 'place' ? slabOf(wrapper, origin.namespace) : undefined
    if (slab) {
      slab.focus()
      slab.scrollIntoView({ block: 'nearest' })
      return
    }
    wrapper.querySelector<HTMLElement>('[data-show-all]')?.focus()
  }, [scopeKey])

  if (!mapAvailable) return <GraphCanvas theme={theme} placementSwitch onBrowseExamples={onBrowseExamples} />

  const openPlace = (namespace: string) => {
    focusTrail.current = true
    setStored({ ...state, scope: { kind: 'place', namespace }, returning: false })
  }
  const showAll = () => {
    focusTrail.current = true
    setStored({ ...state, scope: ALL, returning: false })
  }
  const showMap = () => {
    if (scope.kind === 'place') returnFrom.current = { kind: 'place', namespace: scope.namespace }
    else if (scope.kind === 'all') returnFrom.current = { kind: 'all' }
    else returnFrom.current = null
    setStored({ ...state, scope: MAP, returning: true })
  }

  return (
    <div key={`${key}/${scopeKey}`} ref={wrapperRef} className={state.returning ? 'diagram-view is-returning' : 'diagram-view'}>
      {scope.kind === 'map' ? (
        <section className="graph-panel" aria-label="Project map">
          <div className="graph-heading">
            <h1>Project map</h1>
            <EditorPlacementSwitch />
          </div>
          <div className="graph-canvas">
            <CanvasAtmosphere />
            <ProjectMapView graph={graph} onOpen={openPlace} onShowAll={showAll} />
          </div>
        </section>
      ) : (
        <GraphCanvas
          key={`${key}/${scopeKey}`}
          theme={theme}
          placementSwitch
          onBrowseExamples={onBrowseExamples}
          place={scope.kind === 'place' ? scope.namespace : undefined}
          heading={<ScopeTrail scope={scope} onBack={showMap} backRef={trailBackRef} />}
        />
      )}
    </div>
  )
}
