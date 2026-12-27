// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactNode } from 'react'
import { useViewportStore } from '@xyflow/react'
import { Layers, Maximize2, Minus, Plus, Search, Waypoints, Workflow } from 'lucide-react'
import type { RelationshipType } from '../core'
import { GRAPH_VIEW_MODES } from './graphViews'
import type { GraphViewMode } from './graphViews'

const RELATIONSHIP_TYPES = ['explicit', 'selector', 'inferred', 'unresolved', 'observed'] as const

export function GraphToolbar({ viewMode, onViewMode, query, onQuery, highlightType, onHighlightType, heading, children }: {
  viewMode: GraphViewMode
  onViewMode: (mode: GraphViewMode) => void
  query: string
  onQuery: (query: string) => void
  highlightType: RelationshipType | 'all'
  onHighlightType: (type: RelationshipType | 'all') => void
  heading?: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="graph-heading">
      {heading ?? <h1>Resource architecture</h1>}
      <div className="graph-view-controls">
        <label className="field-with-icon">
          <Layers size={14} aria-hidden="true" />
          <select value={viewMode} onChange={(event) => onViewMode(event.target.value as GraphViewMode)} aria-label="Graph view" title="Choose what the diagram shows">
            {GRAPH_VIEW_MODES.map((mode) => <option key={mode.id} value={mode.id}>{mode.label}</option>)}
          </select>
        </label>
        <label className="field-with-icon">
          <Waypoints size={14} aria-hidden="true" />
          <select value={highlightType} onChange={(event) => onHighlightType(event.target.value as RelationshipType | 'all')} aria-label="Highlight relationship type" title="Highlight one kind of relationship">
            <option value="all">All relationships</option>
            {RELATIONSHIP_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
          </select>
        </label>
        <label className="field-with-icon">
          <Search size={14} aria-hidden="true" />
          <input type="search" value={query} onChange={(event) => onQuery(event.target.value)} placeholder="Filter resources" aria-label="Filter graph resources" autoComplete="off" />
        </label>
      </div>
      {children}
    </div>
  )
}

/** Zoom, fit and layout, floating over the canvas they act on. */
export function CanvasControls({ onZoomIn, onZoomOut, onFit, onAutoLayout, canLayout }: {
  onZoomIn: () => void
  onZoomOut: () => void
  onFit: () => void
  onAutoLayout: () => void
  canLayout: boolean
}) {
  const zoom = useViewportStore((state) => Math.round(state.transform[2] * 100))
  return (
    <div className="canvas-controls" role="group" aria-label="Diagram controls">
      <button type="button" onClick={onZoomOut} aria-label="Zoom out" title="Zoom out"><Minus size={15} aria-hidden="true" /></button>
      <span className="canvas-zoom" aria-label={`Zoom ${zoom} percent`} role="img">{zoom}%</span>
      <button type="button" onClick={onZoomIn} aria-label="Zoom in" title="Zoom in"><Plus size={15} aria-hidden="true" /></button>
      <button type="button" onClick={onFit} aria-label="Fit view" title="Show the whole diagram"><Maximize2 size={14} aria-hidden="true" /><span>Fit view</span></button>
      <button type="button" onClick={onAutoLayout} disabled={!canLayout} aria-label="Auto layout" title="Arrange the resources again"><Workflow size={14} aria-hidden="true" /><span>Auto layout</span></button>
    </div>
  )
}
