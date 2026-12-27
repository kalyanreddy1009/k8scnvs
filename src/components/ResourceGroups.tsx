// SPDX-License-Identifier: AGPL-3.0-only
import { memo, useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react'
import { ChevronRight, Search } from 'lucide-react'
import type { ResourceNode } from '../core'
import { selectDisplayedGraph, useWorkspaceStore } from '../store/workspace'
import { categoryIcons } from './resourceCategories'
import { ResourceName } from './ResourceName'
import { kindLabel, placeLabel } from './resourceLabels'

/** Above this many resources, every group becomes a disclosure that starts closed. */
const LARGE_PROJECT = 200
/** Most rows drawn while searching, so a broad query stays fast. */
const MAX_SEARCH_ROWS = 200

interface GroupView {
  name: string
  /** Every match in the group, including rows that are not drawn. */
  total: number
  rows: ResourceNode[]
}

/** User's open/closed choices, kept for one project only. */
interface Disclosure {
  projectId: string
  open: Record<string, boolean>
}

interface ResourceGroupsProps {
  /** Called after a resource is chosen, so an explorer shown on top of the page can close. */
  onChoose?: () => void
}

/** placeLabel of resources that belong to no namespace. */
const CLUSTER_GROUP = 'Cluster scoped'

/** Small projects group by kind and place. Large ones group by place only, so the group count stays small. */
function groupName(node: ResourceNode, large: boolean): string {
  return large ? placeLabel(node) : `${kindLabel(node)} · ${placeLabel(node)}`
}

function naturalOrder(a: string, b: string): number {
  return a.localeCompare(b, 'en-US', { numeric: true })
}

function compareGroups(a: GroupView, b: GroupView): number {
  const clusterFirst = Number(a.name !== CLUSTER_GROUP) - Number(b.name !== CLUSTER_GROUP)
  return clusterFirst || naturalOrder(a.name, b.name)
}

/** Rows by kind (in the order kinds first appear in the graph), then by name. */
function sortRows(rows: ResourceNode[], kindRank: Map<string, number>): ResourceNode[] {
  const rank = (node: ResourceNode) => kindRank.get(kindLabel(node)) ?? 0
  return [...rows].sort((a, b) => rank(a) - rank(b) || naturalOrder(a.name, b.name))
}

/**
 * Matching resources grouped by name. Small projects keep the order their groups first appear.
 * Large projects sort groups (cluster first, then namespaces) and rows (by kind, then name).
 */
function groupResources(nodes: ResourceNode[], query: string, large: boolean): GroupView[] {
  const normalizedQuery = query.trim().toLocaleLowerCase()
  const kindRank = new Map<string, number>()
  if (large) {
    for (const node of nodes) {
      if (!kindRank.has(kindLabel(node))) kindRank.set(kindLabel(node), kindRank.size)
    }
  }
  const grouped = new Map<string, ResourceNode[]>()
  for (const node of nodes) {
    const matches = `${node.kind} ${node.name} ${node.namespace}`.toLocaleLowerCase().includes(normalizedQuery)
    if (!matches) continue
    const key = groupName(node, large)
    const resources = grouped.get(key) ?? []
    resources.push(node)
    grouped.set(key, resources)
  }
  const groups = [...grouped].map(([name, rows]) => ({
    name,
    total: rows.length,
    rows: large ? sortRows(rows, kindRank) : rows,
  }))
  return large ? groups.sort(compareGroups) : groups
}

/** Keeps the first `limit` rows across the groups, in order. Each group keeps its full total. */
function takeRows(groups: GroupView[], limit: number): GroupView[] {
  let left = limit
  const shown: GroupView[] = []
  for (const group of groups) {
    if (left <= 0) break
    const rows = group.rows.slice(0, left)
    shown.push({ ...group, rows })
    left -= rows.length
  }
  return shown
}

function openGroupsFor(disclosure: Disclosure, projectId: string): Record<string, boolean> {
  return disclosure.projectId === projectId ? disclosure.open : {}
}

interface ResourceRowProps {
  node: ResourceNode
  selected: boolean
  onChoose: (nodeId: string) => void
  /** Large projects group by place, so the row names its kind. */
  withKind?: boolean
}

/** Plain props only, so choosing a resource redraws two rows: the old and the new selection. */
const ResourceRow = memo(function ResourceRow({ node, selected, onChoose, withKind = false }: ResourceRowProps) {
  const Icon = categoryIcons[node.category]
  const detail = node.missing ? 'Named by another resource' : node.provenance
  const kind = node.missing ? node.missing.kind : node.kind
  return (
    <button
      className={`resource-row${selected ? ' selected' : ''}`}
      type="button"
      onClick={() => onChoose(node.id)}
      aria-pressed={selected}
      title={`${node.name} · ${node.provenance}`}
    >
      <span className={`resource-tile small ${node.category}`}><Icon size={14} strokeWidth={1.8} aria-hidden="true" /></span>
      <span className="resource-row-copy">
        <span className="resource-row-name"><ResourceName name={node.missing?.name ?? node.name} /></span>
        <span className="resource-row-meta">
          {withKind ? `${kind} · ${detail}` : detail}
          {node.replicas !== undefined && ` · ${node.replicas} ${node.replicas === 1 ? 'replica' : 'replicas'}`}
        </span>
      </span>
    </button>
  )
})

interface GroupProps {
  group: GroupView
  selectedNodeId: string | null
  onChoose: (nodeId: string) => void
}

function PlainGroup({ group, selectedNodeId, onChoose }: GroupProps) {
  return (
    <section className="resource-group">
      <h3>{group.name}</h3>
      <div className="resource-list">
        {group.rows.map((node) => (
          <ResourceRow key={node.id} node={node} selected={node.id === selectedNodeId} onChoose={onChoose} />
        ))}
      </div>
    </section>
  )
}

interface DisclosureGroupProps extends GroupProps {
  open: boolean
  /** True while searching: groups show their matches and cannot be closed. */
  locked: boolean
  onToggle: (name: string) => void
}

function DisclosureGroup({ group, open, locked, selectedNodeId, onChoose, onToggle }: DisclosureGroupProps) {
  const listId = useId()
  return (
    <section className="resource-group">
      <h3>
        <button
          type="button"
          className="resource-group-toggle"
          aria-expanded={open}
          aria-controls={listId}
          disabled={locked}
          onClick={() => onToggle(group.name)}
        >
          <ChevronRight size={14} aria-hidden="true" />
          <span className="resource-group-name">{group.name}</span>
          <span className="resource-group-count">{group.total.toLocaleString('en-US')}</span>
        </button>
      </h3>
      <div id={listId} className="resource-list">
        {open && group.rows.map((node) => (
          <ResourceRow key={node.id} node={node} selected={node.id === selectedNodeId} onChoose={onChoose} withKind />
        ))}
      </div>
    </section>
  )
}

export const ResourceGroups = memo(function ResourceGroups({ onChoose }: ResourceGroupsProps) {
  const projectId = useWorkspaceStore((state) => state.projectId)
  const graph = useWorkspaceStore(selectDisplayedGraph)
  const selectedNodeId = useWorkspaceStore((state) => state.selectedNodeId)
  const selectionSequence = useWorkspaceStore((state) => state.selectionSequence)
  const selectNode = useWorkspaceStore((state) => state.selectNode)

  const [query, setQuery] = useState('')
  // Typing stays smooth: the list catches up with the query after the keystroke is drawn.
  const deferredQuery = useDeferredValue(query)
  const searching = deferredQuery.trim() !== ''
  const [disclosure, setDisclosure] = useState<Disclosure>({ projectId, open: {} })
  const [seenSelection, setSeenSelection] = useState({ selectedNodeId: null as string | null, selectionSequence: -1, projectId: '' })
  const listRef = useRef<HTMLDivElement>(null)
  const revealedSelection = useRef<string | null>(null)

  const isLarge = graph.nodes.length > LARGE_PROJECT
  const selectionChanged = seenSelection.selectedNodeId !== selectedNodeId
    || seenSelection.selectionSequence !== selectionSequence
    || seenSelection.projectId !== projectId
  if (selectionChanged) {
    // Adjusting state while rendering, not in an effect: a new selection opens its group at once.
    // It runs on each selection, not on each graph change, so a closed group stays closed.
    setSeenSelection({ selectedNodeId, selectionSequence, projectId })
    const node = selectedNodeId === null ? undefined : graph.nodes.find((candidate) => candidate.id === selectedNodeId)
    if (isLarge && node) {
      const name = groupName(node, true)
      setDisclosure({ projectId, open: { ...openGroupsFor(disclosure, projectId), [name]: true } })
    }
  }

  const { groups, matchCount } = useMemo(() => {
    const matching = groupResources(graph.nodes, deferredQuery, isLarge)
    return {
      groups: searching ? takeRows(matching, MAX_SEARCH_ROWS) : matching,
      matchCount: matching.reduce((sum, group) => sum + group.total, 0),
    }
  }, [graph.nodes, deferredQuery, searching, isLarge])

  // The row exists only after its group has opened, so this runs after each commit and
  // scrolls once per selection, when the selected row is first drawn.
  useEffect(() => {
    const key = `${projectId}:${selectedNodeId}:${selectionSequence}`
    if (!isLarge || selectedNodeId === null || revealedSelection.current === key) return
    const row = listRef.current?.querySelector('.resource-row.selected')
    if (!row) return
    revealedSelection.current = key
    row.scrollIntoView?.({ block: 'nearest' })
  })

  const choose = useCallback((nodeId: string) => {
    selectNode(nodeId)
    onChoose?.()
  }, [selectNode, onChoose])

  const toggle = useCallback((name: string) => {
    setDisclosure((previous) => {
      const open = openGroupsFor(previous, projectId)
      return { projectId, open: { ...open, [name]: !open[name] } }
    })
  }, [projectId])

  const openGroups = openGroupsFor(disclosure, projectId)

  return (
    <>
      <div className="explorer-section-heading">
        <h2>Resources</h2>
        <span>{graph.nodes.length}<span className="visually-hidden"> resources</span></span>
      </div>
      <label className="search-field">
        <Search size={15} aria-hidden="true" />
        <span className="visually-hidden">Search resources</span>
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search resources"
          autoComplete="off"
        />
      </label>

      <div ref={listRef} className="resource-groups">
        {groups.length === 0 ? (
          <p className="explorer-empty">
            {graph.nodes.length === 0
              ? 'No resources yet.'
              : 'No resources match this search.'}
          </p>
        ) : (
          groups.map((group) => {
            if (!isLarge) {
              return <PlainGroup key={group.name} group={group} selectedNodeId={selectedNodeId} onChoose={choose} />
            }
            return (
              <DisclosureGroup
                key={group.name}
                group={group}
                open={searching || openGroups[group.name] === true}
                locked={searching}
                selectedNodeId={selectedNodeId}
                onChoose={choose}
                onToggle={toggle}
              />
            )
          })
        )}
        {searching && matchCount > MAX_SEARCH_ROWS && (
          <p className="resource-search-limit">
            {`Showing the first ${MAX_SEARCH_ROWS} of ${matchCount.toLocaleString('en-US')} matches. Type more to narrow it down.`}
          </p>
        )}
      </div>
    </>
  )
})
