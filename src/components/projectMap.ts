// SPDX-License-Identifier: AGPL-3.0-only
import type { Diagnostic, ResourceCategory, ResourceGraph, ResourceNode } from '../core'

export interface MapPlace {
  /** The namespace, or '' for resources that belong to the whole cluster. */
  namespace: string
  resources: number
  pods: number
  categories: Array<{ category: ResourceCategory; count: number }>
  errors: number
  warnings: number
}

export interface MapFolder {
  name: string
  places: MapPlace[]
}

const CATEGORY_ORDER: readonly ResourceCategory[] = [
  'workload',
  'network',
  'storage',
  'configuration',
  'security',
  'infrastructure',
  'unknown',
]
const CATEGORY_RANK = new Map(CATEGORY_ORDER.map((category, rank) => [category, rank]))

interface PlaceDraft {
  namespace: string
  resources: number
  pods: number
  categories: Map<ResourceCategory, number>
  errors: number
  warnings: number
  /** Folder votes from declared resources. */
  declaredFolders: Map<string, number>
  /** Folder votes from every sourced resource, used when a place has no declared one. */
  anyFolders: Map<string, number>
}

function compareNames(left: string, right: string): number {
  return left.localeCompare(right, 'en-US', { numeric: true })
}

function directorySegments(file: string): string[] {
  return file.split(/[\\/]/).filter(Boolean).slice(0, -1)
}

/** How many leading folders every sourced file shares; those are dropped before grouping. */
function sharedFolderDepth(directories: string[][]): number {
  const first = directories[0]
  if (first === undefined) return 0
  let depth = first.length
  for (const segments of directories) {
    let index = 0
    while (index < depth && segments[index] === first[index]) index += 1
    depth = index
  }
  return depth
}

function emptyDraft(namespace: string): PlaceDraft {
  return {
    namespace,
    resources: 0,
    pods: 0,
    categories: new Map(),
    errors: 0,
    warnings: 0,
    declaredFolders: new Map(),
    anyFolders: new Map(),
  }
}

function addVote(votes: Map<string, number>, folder: string): void {
  votes.set(folder, (votes.get(folder) ?? 0) + 1)
}

function countNode(draft: PlaceDraft, node: ResourceNode, folder: string | undefined): void {
  if (node.kind === 'Pod') draft.pods += 1
  if (node.kind === 'PodGroup') draft.pods += node.memberCount ?? 0
  if (folder !== undefined) addVote(draft.anyFolders, folder)
  if (node.provenance !== 'declared' || node.missing) return

  draft.resources += 1
  draft.categories.set(node.category, (draft.categories.get(node.category) ?? 0) + 1)
  if (folder !== undefined) addVote(draft.declaredFolders, folder)
}

function countDiagnostic(draft: PlaceDraft, diagnostic: Diagnostic): void {
  if (diagnostic.severity === 'error') draft.errors += 1
  if (diagnostic.severity === 'warning') draft.warnings += 1
}

/** The folder with the most declared resources; ties go to the first by name. */
function chooseFolder(draft: PlaceDraft): string {
  const votes = draft.declaredFolders.size > 0 ? draft.declaredFolders : draft.anyFolders
  let best: string | undefined
  let bestCount = 0
  for (const [folder, count] of votes) {
    if (count > bestCount || (count === bestCount && best !== undefined && compareNames(folder, best) < 0)) {
      best = folder
      bestCount = count
    }
  }
  return best ?? ''
}

function finishPlace(draft: PlaceDraft): MapPlace {
  const categories = [...draft.categories]
    .filter(([, count]) => count > 0)
    .map(([category, count]) => ({ category, count }))
    .sort((left, right) => right.count - left.count || CATEGORY_RANK.get(left.category)! - CATEGORY_RANK.get(right.category)!)
  return {
    namespace: draft.namespace,
    resources: draft.resources,
    pods: draft.pods,
    categories,
    errors: draft.errors,
    warnings: draft.warnings,
  }
}

function groupByFolder(places: Array<{ folder: string; place: MapPlace }>): MapFolder[] {
  const folders = new Map<string, MapPlace[]>()
  for (const { folder, place } of places) {
    folders.set(folder, [...(folders.get(folder) ?? []), place])
  }
  // One folder means the map has nothing to group by, so it gets the cluster-wide name.
  if (folders.size === 1) {
    return [{ name: '', places: [...folders.values()][0]! }]
  }
  return [...folders]
    .sort(([left], [right]) => compareNames(left, right))
    .map(([name, folderPlaces]) => ({ name, places: folderPlaces }))
}

/** One slab per namespace, grouped by the folder its resources were declared in. */
export function projectMap(graph: ResourceGraph): MapFolder[] {
  const sourced = graph.nodes.filter((node) => (node.source?.file ?? '') !== '')
  const depth = sharedFolderDepth(sourced.map((node) => directorySegments(node.source!.file)))
  const folderOf = (node: ResourceNode): string | undefined => {
    const file = node.source?.file ?? ''
    if (file === '') return undefined
    return directorySegments(file).slice(depth)[0] ?? ''
  }

  const drafts = new Map<string, PlaceDraft>()
  const placeOfId = new Map<string, PlaceDraft>()
  for (const node of graph.nodes) {
    const draft = drafts.get(node.namespace) ?? emptyDraft(node.namespace)
    drafts.set(node.namespace, draft)
    if (!placeOfId.has(node.id)) placeOfId.set(node.id, draft)
    if (node.resourceId !== undefined && !placeOfId.has(node.resourceId)) placeOfId.set(node.resourceId, draft)
    countNode(draft, node, folderOf(node))
  }

  for (const diagnostic of graph.diagnostics) {
    const draft = diagnostic.resourceId === undefined ? undefined : placeOfId.get(diagnostic.resourceId)
    if (draft !== undefined) countDiagnostic(draft, diagnostic)
  }

  const places = [...drafts.values()]
    .map((draft) => ({ folder: chooseFolder(draft), place: finishPlace(draft) }))
    .sort((left, right) => compareNames(left.place.namespace, right.place.namespace))
  return groupByFolder(places)
}
