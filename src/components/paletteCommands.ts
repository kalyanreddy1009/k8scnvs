// SPDX-License-Identifier: AGPL-3.0-only
import type { RefObject } from 'react'
import {
  AlertTriangle, Code2, FileArchive, FileCode2, FileOutput, FilePlus2, FolderOpen, FolderUp, GraduationCap, Layers, LayoutTemplate, Lightbulb, SunMoon,
} from 'lucide-react'
import type { ResourceNode } from '../core'
import { exampleProjects } from '../examples/catalog'
import { EXAMPLE_FAILED, EXAMPLE_SAVE_FAILED, openExample } from '../examples/openExample'
import { lessonCatalog } from '../learning/catalog'
import { useWorkspaceStore } from '../store/workspace'
import { useWorkbenchLayout } from '../store/workbenchLayout'
import type { Command } from './commandSearch'
import { destinations } from './destinations'
import type { ProductDestination } from './destinations'
import { placements } from './editorPlacements'
import { focusYamlEditor } from './focusYamlEditor'
import { showGuide } from './guideSteps'
import { GRAPH_VIEW_MODES } from './graphViews'
import { categoryIcons } from './resourceCategories'
import { kindLabel } from './resourceLabels'
import type { TopBarActions } from './TopBar'

export interface CommandContext {
  /** The resources of the diagram on screen. */
  nodes: ResourceNode[]
  destination: ProductDestination
  onNavigate: (destination: ProductDestination) => void
  onOpenLesson: (lessonId: string) => void
  onToggleTheme: () => void
  onBrowseExamples: () => void
  onShowProblems: () => void
  topBar: RefObject<TopBarActions | null>
}

/** Everything the app can do, as one searchable list. */
export function buildCommands({
  nodes, destination, onNavigate, onOpenLesson, onToggleTheme, onBrowseExamples, onShowProblems, topBar,
}: CommandContext): Command[] {
  const inStudio = (action: () => void) => () => {
    onNavigate('architecture')
    // The Studio page has to be on screen before its editor or diagram can respond.
    window.requestAnimationFrame(action)
  }
  const action = (id: string, title: string, icon: Command['icon'], run: () => void, keywords?: string): Command =>
    ({ id: `action:${id}`, title, group: 'Actions', icon, run, keywords })

  return [
    ...destinations.map(({ id, label, icon }): Command => ({
      id: `go:${id}`, title: label, group: 'Go to', icon, run: () => onNavigate(id), detail: id === destination ? 'Open now' : undefined,
    })),
    action('yaml', 'Edit YAML', Code2, inStudio(focusYamlEditor), 'editor manifest source'),
    action('problems', 'Show problems', AlertTriangle, inStudio(onShowProblems), 'diagnostics errors warnings'),
    action('import-yaml', 'Import YAML file', FileCode2, () => topBar.current?.importYaml(), 'open upload manifest'),
    action('import-folder', 'Import folder', FolderUp, () => topBar.current?.importFolder(), 'open upload directory'),
    action('import-zip', 'Import ZIP archive', FileArchive, () => topBar.current?.importZip(), 'open upload'),
    action('export', 'Export…', FileOutput, () => topBar.current?.openExport(), 'download save svg png pdf json yaml diagram'),
    action('projects', 'Manage saved projects', FolderOpen, () => topBar.current?.manageProjects(), 'open rename delete variant new'),
    action('examples', 'Browse examples', LayoutTemplate, onBrowseExamples, 'sample template demo'),
    action('guide', 'Show the guide', Lightbulb, () => { showGuide(); onNavigate('architecture') }, 'tour tips next steps help'),
    ...placements.map(({ id, label, icon }) =>
      action(`editor-${id}`, label, icon, inStudio(() => useWorkbenchLayout.getState().setEditor(id)), 'layout split panel hide show')),
    action('theme', 'Switch between light and dark', SunMoon, onToggleTheme, 'theme appearance mode'),
    ...GRAPH_VIEW_MODES.map(({ id, label }): Command => ({
      id: `view:${id}`, title: label, group: 'Graph views', icon: Layers, run: inStudio(() => useWorkspaceStore.getState().setViewMode(id)), keywords: 'diagram',
    })),
    ...exampleProjects.map((example): Command => ({
      id: `example:${example.id}`, title: example.title, group: 'Examples', detail: example.summary, icon: FilePlus2,
      // The palette has no message area, so a failure is shown in an alert.
      run: () => {
        void openExample(example).then((result) => {
          if (result === 'opened') onNavigate('architecture')
          if (result === 'save-failed') window.alert(EXAMPLE_SAVE_FAILED)
        }, () => window.alert(EXAMPLE_FAILED))
      },
    })),
    ...lessonCatalog.map((lesson): Command => ({
      id: `lesson:${lesson.id}`, title: lesson.title, group: 'Lessons', icon: GraduationCap, run: () => onOpenLesson(lesson.id),
    })),
    // A lesson has a graph of its own, which closes when Studio opens.
    ...(destination === 'learning' ? [] : nodes).map((node): Command => ({
      id: `resource:${node.id}`,
      title: node.missing?.name ?? node.name,
      group: 'Resources',
      detail: `${kindLabel(node)}${node.namespace ? ` · ${node.namespace}` : ''}${node.provenance === 'declared' ? '' : ` · ${node.provenance}`}`,
      icon: categoryIcons[node.category],
      run: inStudio(() => useWorkspaceStore.getState().selectNode(node.id)),
    })),
  ]
}
