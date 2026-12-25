// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { Braces, FileCode2, FileOutput, FileText, Image, PenTool } from 'lucide-react'
import { downloadBlob, downloadJson } from '../exporters/download'
import { createInventoryReport, createLearningProgressReport, createRelationshipReport, projectContainsSecrets } from '../exporters/reports'
import { lessonCatalog } from '../learning/catalog'
import { exportLearningProgress } from '../learning/progress'
import { selectDisplayedGraph, toStoredProject, useWorkspaceStore } from '../store/workspace'
import { sourceMayContainSecret } from '../persistence/secrets'
import { Menu, MenuItem } from './Menu'
import { filterGraphByView, GRAPH_VIEW_MODES } from './graphViews'

type DiagramFormat = 'svg' | 'png' | 'pdf'

function fileBase(value: string): string {
  return value.replace(/[^a-z0-9._-]+/gi, '-').replace(/^\.+/, '').replace(/-+/g, '-') || 'k8scnvs'
}

export function ExportMenu({ theme, onNotice }: {
  theme: 'dark' | 'light'
  onNotice: (notice: string | null) => void
}) {
  const [busy, setBusy] = useState(false)
  const hasGraph = useWorkspaceStore((state) => (state.lastValidAnalysis?.graph.nodes.length ?? 0) > 0)

  function downloadYaml() {
    onNotice(null)
    const { source, fileName, markSaved } = useWorkspaceStore.getState()
    if (sourceMayContainSecret(source) && !window.confirm(
      'This YAML export includes the original manifest source and Secret values. Download the sensitive source?',
    )) return
    try {
      downloadBlob(
        new Blob([source], { type: 'application/yaml;charset=utf-8' }),
        fileName.split('/').pop() || 'manifest.yaml',
      )
      markSaved()
    } catch (error) {
      onNotice(error instanceof Error ? `Download failed: ${error.message}` : 'Download failed.')
    }
  }

  function exportReport(kind: 'inventory' | 'relationships' | 'project' | 'learning') {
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
    <Menu label="Export project and diagram" text={busy ? 'Exporting…' : 'Export'} icon={FileOutput} className="export-menu" busy={busy}>
      <MenuItem label="Download YAML" hint="(current manifest)" icon={FileCode2} disabled={busy} onSelect={downloadYaml} />
      <div className="menu-section">Diagram</div>
      <MenuItem label="SVG diagram" icon={PenTool} disabled={busy || !hasGraph} onSelect={() => void exportDiagram('svg')} />
      <MenuItem label="PNG diagram" icon={Image} disabled={busy || !hasGraph} onSelect={() => void exportDiagram('png')} />
      <MenuItem label="PDF diagram" icon={FileText} disabled={busy || !hasGraph} onSelect={() => void exportDiagram('pdf')} />
      <div className="menu-section">Data</div>
      <MenuItem label="Resource inventory (JSON)" icon={Braces} disabled={busy} onSelect={() => exportReport('inventory')} />
      <MenuItem label="Relationship data (JSON)" icon={Braces} disabled={busy} onSelect={() => exportReport('relationships')} />
      <MenuItem label="Project configuration (JSON)" icon={Braces} disabled={busy} onSelect={() => exportReport('project')} />
      <MenuItem label="Learning progress (JSON)" icon={Braces} disabled={busy} onSelect={() => exportReport('learning')} />
    </Menu>
  )
}
