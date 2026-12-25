// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useMemo, useRef, useState } from 'react'
import { FileCode2, PanelLeftClose, Search } from 'lucide-react'
import type { ResourceNode } from '../core'
import { useWorkspaceStore } from '../store/workspace'
import { selectDisplayedGraph } from '../store/workspace'
import { categoryIcons } from './resourceCategories'
import { ResourceName } from './ResourceName'
import { kindLabel, placeLabel } from './resourceLabels'

interface ProjectExplorerProps {
  onCollapse: () => void
  /** Called after a file or resource is chosen, so an explorer shown on top of the page can close. */
  onChoose?: () => void
}

export function ProjectExplorer({ onCollapse, onChoose }: ProjectExplorerProps) {
  const [query, setQuery] = useState('')
  const files = useWorkspaceStore((state) => state.files)
  const activeFileId = useWorkspaceStore((state) => state.activeFileId)
  const secretPersistenceOptIn = useWorkspaceStore((state) => state.secretPersistenceOptIn)
  const persistenceStatus = useWorkspaceStore((state) => state.persistenceStatus)
  const activateFile = useWorkspaceStore((state) => state.activateFile)
  const graph = useWorkspaceStore(selectDisplayedGraph)
  const selectedNodeId = useWorkspaceStore((state) => state.selectedNodeId)
  const selectNode = useWorkspaceStore((state) => state.selectNode)

  const filesRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    filesRef.current?.querySelector('[aria-current="page"]')?.scrollIntoView?.({ block: 'nearest' })
  }, [activeFileId])

  const groups = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase()
    const matching = graph.nodes.filter((node) =>
      `${node.kind} ${node.name} ${node.namespace}`
        .toLocaleLowerCase()
        .includes(normalizedQuery),
    )
    const grouped = new Map<string, ResourceNode[]>()
    for (const node of matching) {
      const key = `${kindLabel(node)} · ${placeLabel(node)}`
      const resources = grouped.get(key) ?? []
      resources.push(node)
      grouped.set(key, resources)
    }
    return [...grouped.entries()]
  }, [graph.nodes, query])

  return (
    <aside className="project-explorer" aria-label="Project and resource explorer">
      <div className="panel-heading">
        <h2>Files</h2>
        <button
          className="icon-button compact"
          type="button"
          onClick={onCollapse}
          aria-label="Collapse project explorer"
          title="Collapse project explorer"
        >
          <PanelLeftClose size={16} aria-hidden="true" />
        </button>
      </div>

      <div ref={filesRef} className="project-files" role="group" aria-label="Project files">
        {files.map((file) => (
          <button
            className={`project-file-row${file.id === activeFileId ? ' active' : ''}`}
            key={file.id}
            type="button"
            onClick={() => { activateFile(file.id); onChoose?.() }}
            aria-current={file.id === activeFileId ? 'page' : undefined}
          >
            <FileCode2 size={16} aria-hidden="true" />
            <span title={file.name}>{file.name}</span>
            {file.source !== file.savedSource && (
              <>
                <span className="unsaved-dot" aria-hidden="true" />
                <span className="visually-hidden">Unsaved changes in {file.name}</span>
              </>
            )}
            {((file.containsSecret && !secretPersistenceOptIn) || ['error', 'conflict', 'unavailable'].includes(persistenceStatus)) && (
              <span className="not-saved-label">Not saved</span>
            )}
          </button>
        ))}
      </div>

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

      <div className="resource-groups">
        {groups.length === 0 ? (
          <p className="explorer-empty">
            {graph.nodes.length === 0
              ? 'No resources yet.'
              : 'No resources match this search.'}
          </p>
        ) : (
          groups.map(([group, resources]) => {
            const Icon = categoryIcons[resources[0]!.category]
            return (
            <section className="resource-group" key={group}>
              <h3>{group}</h3>
              <div className="resource-list">
                {resources.map((node) => (
                  <button
                    className={`resource-row${selectedNodeId === node.id ? ' selected' : ''}`}
                    type="button"
                    key={node.id}
                    onClick={() => { selectNode(node.id); onChoose?.() }}
                    aria-pressed={selectedNodeId === node.id}
                    title={`${node.name} · ${node.provenance}`}
                  >
                    <span className={`resource-tile small ${node.category}`}><Icon size={14} strokeWidth={1.8} aria-hidden="true" /></span>
                    <span className="resource-row-copy">
                      <span className="resource-row-name"><ResourceName name={node.missing?.name ?? node.name} /></span>
                      <span className="resource-row-meta">
                        {node.missing ? 'Named by another resource' : node.provenance}
                        {node.replicas !== undefined && ` · ${node.replicas} ${node.replicas === 1 ? 'replica' : 'replicas'}`}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </section>
            )
          })
        )}
      </div>
    </aside>
  )
}
