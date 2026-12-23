// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from 'react'
import { FileOutput } from 'lucide-react'
import { downloadBlob, downloadJson } from '../exporters/download'
import { createInventoryReport, createLearningProgressReport, createRelationshipReport, projectContainsSecrets } from '../exporters/reports'
import { lessonCatalog } from '../learning/catalog'
import { exportLearningProgress } from '../learning/progress'
import { selectDisplayedGraph, toStoredProject, useWorkspaceStore } from '../store/workspace'
import { filterGraphByView, GRAPH_VIEW_MODES } from './graphViews'

type DiagramFormat = 'svg' | 'png' | 'pdf'

function fileBase(value: string): string {
  return value.replace(/[^a-z0-9._-]+/gi, '-').replace(/^\.+/, '').replace(/-+/g, '-') || 'k8scnvs'
}

export function ExportMenu({ theme, onNotice }: {
  theme: 'dark' | 'light'
  onNotice: (notice: string | null) => void
}) {
  const detailsRef = useRef<HTMLDetailsElement>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const hasGraph = useWorkspaceStore((state) => (state.lastValidAnalysis?.graph.nodes.length ?? 0) > 0)

  function close() {
    detailsRef.current?.removeAttribute('open')
  }

  useEffect(() => {
    if (!open) return
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !detailsRef.current?.contains(event.target)) close()
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      // Capture and stop: Escape closes the menu first, and only then the inspector.
      event.preventDefault()
      event.stopPropagation()
      close()
      detailsRef.current?.querySelector('summary')?.focus()
    }
    document.addEventListener('pointerdown', closeOutside, true)
    document.addEventListener('keydown', closeOnEscape, true)
    return () => {
      document.removeEventListener('pointerdown', closeOutside, true)
      document.removeEventListener('keydown', closeOnEscape, true)
    }
  }, [open])

  function exportReport(kind: 'inventory' | 'relationships' | 'project' | 'learning') {
    close()
    onNotice(null)
    try {
      const state = useWorkspaceStore.getState()
      const base = fileBase(state.projectName)
      if (kind === 'project') {
        const project = toStoredProject(state)
        if (projectContainsSecrets(project) && !window.confirm(
          'This project export includes original manifest source and Secret values. Export the sensitive project configuration?',
        )) return
        downloadJson(project, `${base}-project.json`)
      } else if (kind === 'learning') {
        const progress = exportLearningProgress(state.projectId, lessonCatalog)
        downloadJson(createLearningProgressReport(state, progress), `${base}-learning.json`)
      } else {
        downloadJson(
          kind === 'inventory' ? createInventoryReport(state) : createRelationshipReport(state),
          `${base}-${kind}.json`,
        )
      }
      onNotice(`Exported ${kind === 'project' ? 'project configuration' : kind === 'learning' ? 'learning progress' : kind}.`)
    } catch (error) {
      onNotice(error instanceof Error ? `Export failed: ${error.message}` : 'Export failed.')
    }
  }

  async function exportDiagram(format: DiagramFormat) {
    close()
    setBusy(true)
    onNotice(null)
    try {
      const state = useWorkspaceStore.getState()
      const graph = filterGraphByView(selectDisplayedGraph(state), state.viewMode)
      if (graph.nodes.length === 0) throw new Error('There are no resources in this view to export.')
      const variant = state.variants.find((candidate) => candidate.id === state.activeVariantId)
      const viewLabel = GRAPH_VIEW_MODES.find((mode) => mode.id === state.viewMode)?.label ?? state.viewMode
      const { createDiagram } = await import('../exporters/diagram')
      const diagram = await createDiagram({
        title: `${state.projectName} — ${variant?.name ?? state.activeVariantId}`,
        subtitle: viewLabel,
        stale: state.currentAnalysis !== null && !state.currentAnalysis.valid,
        theme,
        graph,
        positions: { ...(variant?.layout ?? state.layout) },
      })
      const base = `${fileBase(state.projectName)}-${state.viewMode}`
      if (format === 'svg') {
        downloadBlob(new Blob([diagram.svg], { type: 'image/svg+xml;charset=utf-8' }), `${base}.svg`)
      } else {
        const raster = await import('../exporters/raster')
        const blob = format === 'png' ? await raster.diagramPng(diagram) : await raster.diagramPdf(diagram)
        downloadBlob(blob, `${base}.${format}`)
      }
      onNotice(`Exported ${format.toUpperCase()} diagram.`)
    } catch (error) {
      onNotice(error instanceof Error ? `Diagram export failed: ${error.message}` : 'Diagram export failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <details ref={detailsRef} className="export-menu" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="button secondary" aria-label="Export project and diagram" title="Export" aria-busy={busy}>
        <FileOutput size={15} aria-hidden="true" />
        <span>{busy ? 'Exporting…' : 'Export'}</span>
      </summary>
      <div className="export-menu-items" aria-label="Export formats">
        <button type="button" disabled={busy || !hasGraph} onClick={() => void exportDiagram('svg')}>SVG diagram</button>
        <button type="button" disabled={busy || !hasGraph} onClick={() => void exportDiagram('png')}>PNG diagram</button>
        <button type="button" disabled={busy || !hasGraph} onClick={() => void exportDiagram('pdf')}>PDF diagram</button>
        <button type="button" disabled={busy} onClick={() => exportReport('inventory')}>Resource inventory (JSON)</button>
        <button type="button" disabled={busy} onClick={() => exportReport('relationships')}>Relationship data (JSON)</button>
        <button type="button" disabled={busy} onClick={() => exportReport('project')}>Project configuration (JSON)</button>
        <button type="button" disabled={busy} onClick={() => exportReport('learning')}>Learning progress (JSON)</button>
      </div>
    </details>
  )
}
