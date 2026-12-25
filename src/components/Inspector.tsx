// SPDX-License-Identifier: AGPL-3.0-only
import { useMemo, useState } from 'react'
import type { KeyboardEvent } from 'react'
import {
  ArrowDownLeft,
  ArrowUpRight,
  Braces,
  FileQuestion,
  MousePointer2,
  X,
} from 'lucide-react'
import YAML from 'yaml'
import { getKindModule, kindRegistry, redactResource, redactedAnnotations } from '../core'
import type {
  NormalizedResource,
  ResourceNode,
  ResourceRelationship,
} from '../core'
import {
  selectDisplayedGraph,
  useWorkspaceStore,
} from '../store/workspace'
import { categoryIcons } from './resourceCategories'
import { kindLabel } from './resourceLabels'

type InspectorTab = 'overview' | 'configuration' | 'relationships' | 'yaml' | 'explanation'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function formatPorts(ports: ResourceNode['containers'][number]['ports']): string {
  if (ports.length === 0) return 'No ports declared'
  return ports
    .map(
      (port) =>
        `${port.name ? `${port.name}: ` : ''}${port.containerPort}${port.protocol ? `/${port.protocol}` : ''}`,
    )
    .join(', ')
}

function LabelChips({ labels, emptyLabel = 'No labels' }: { labels: Record<string, string>; emptyLabel?: string }) {
  const entries = Object.entries(labels)
  if (entries.length === 0) return <span className="muted-copy">{emptyLabel}</span>
  return (
    <div className="label-chips">
      {entries.map(([key, value]) => (
        <span className="label-chip" key={key}>
          {key}={value}
        </span>
      ))}
    </div>
  )
}

function RelationshipList({
  node,
  relationships,
}: {
  node: ResourceNode
  relationships: ResourceRelationship[]
}) {
  const graph = useWorkspaceStore(selectDisplayedGraph)
  const selectEdge = useWorkspaceStore((state) => state.selectEdge)
  const incoming = relationships.filter((edge) => edge.target === node.id)
  const outgoing = relationships.filter((edge) => edge.source === node.id)

  const renderGroup = (
    title: string,
    edges: ResourceRelationship[],
    direction: 'incoming' | 'outgoing',
  ) => (
    <section className="relationship-group">
      <h3>{title}</h3>
      {edges.length === 0 ? (
        <p className="muted-copy">No {title.toLocaleLowerCase()} relationships.</p>
      ) : (
        edges.map((edge) => {
          const relatedId = direction === 'incoming' ? edge.source : edge.target
          const related = graph.nodes.find((candidate) => candidate.id === relatedId)
          return (
            <button
              className="relationship-row"
              type="button"
              key={edge.id}
              onClick={() => selectEdge(edge.id)}
            >
              <span className="relationship-row-heading">
                {direction === 'incoming' ? (
                  <ArrowDownLeft size={15} aria-hidden="true" />
                ) : (
                  <ArrowUpRight size={15} aria-hidden="true" />
                )}
                <strong>{related ? `${related.kind} · ${related.name}` : relatedId}</strong>
                <span>{edge.type}</span>
              </span>
              <span className="relationship-explanation">{edge.explanation}</span>
            </button>
          )
        })
      )}
    </section>
  )

  return (
    <div className="relationship-lists">
      {renderGroup('Incoming', incoming, 'incoming')}
      {renderGroup('Outgoing', outgoing, 'outgoing')}
    </div>
  )
}

function NodeInspector({
  node,
  declaredResource,
}: {
  node: ResourceNode
  declaredResource?: NormalizedResource
}) {
  const [activeTab, setActiveTab] = useState<InspectorTab>('overview')
  const graph = useWorkspaceStore(selectDisplayedGraph)
  const source = node.source ?? declaredResource?.source
  const redactedRaw = useMemo(() => node.raw ? redactResource(node.raw) : undefined, [node.raw])
  const apiVersion = declaredResource?.apiVersion ?? (typeof redactedRaw?.apiVersion === 'string' ? redactedRaw.apiVersion : '')
  const kindModule = getKindModule(apiVersion, node.kind) ?? (node.synthetic
    ? [...kindRegistry.values()].find((module) => module.kind === node.kind)
    : undefined)
  const explanation = kindModule ?? {
    kind: node.kind || 'Kubernetes resource',
    summary: '',
    explanation: 'This resource is read from the local YAML document. k8scnvs shows its declared structure and any relationships supplied by the analysis pipeline without implying live cluster state.',
  }
  const configuration = Object.fromEntries(Object.entries(redactedRaw ?? {}).filter(([key]) =>
    key !== 'apiVersion' && key !== 'kind' && key !== 'metadata'))
  const template = isRecord(declaredResource?.spec.template) ? declaredResource.spec.template : undefined
  const templateMetadata = isRecord(template?.metadata) ? template.metadata : undefined
  const ownAnnotations = isRecord(redactedRaw?.metadata) ? redactedRaw.metadata.annotations : undefined
  const annotations = redactedAnnotations(
    node.synthetic
      ? ownAnnotations ?? templateMetadata?.annotations ?? {}
      : declaredResource?.annotations ?? ownAnnotations ?? {},
  )
  const tabs: Array<{ id: InspectorTab; label: string }> = [
    { id: 'overview', label: 'Overview' },
    ...(Object.keys(configuration).length > 0 ? [{ id: 'configuration' as const, label: 'Configuration' }] : []),
    ...(graph.edges.some((edge) => edge.source === node.id || edge.target === node.id)
      ? [{ id: 'relationships' as const, label: 'Relationships' }] : []),
    ...(!node.synthetic && redactedRaw ? [{ id: 'yaml' as const, label: 'YAML' }] : []),
    { id: 'explanation', label: 'Explanation' },
  ]
  const selectedTab = tabs.some((tab) => tab.id === activeTab) ? activeTab : 'overview'

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const currentIndex = tabs.findIndex((tab) => tab.id === selectedTab)
    let nextIndex: number | undefined
    if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % tabs.length
    if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + tabs.length) % tabs.length
    if (event.key === 'Home') nextIndex = 0
    if (event.key === 'End') nextIndex = tabs.length - 1
    if (nextIndex === undefined) return
    event.preventDefault()
    const nextTab = tabs[nextIndex]!
    setActiveTab(nextTab.id)
    document.getElementById(`tab-${nextTab.id}`)?.focus()
  }

  const Icon = categoryIcons[node.category]
  return (
    <>
      <div className="inspector-heading">
        <div className="inspector-kind-line">
          <span className={`resource-tile small ${node.category}`}><Icon size={15} strokeWidth={1.8} aria-hidden="true" /></span>
          <span>{kindLabel(node)}</span>
          <span className={`provenance-badge ${node.provenance}`}>
            {node.provenance}
          </span>
        </div>
        <h2>{node.name}</h2>
        <p>{node.scope === 'unknown' ? 'Scope unknown' : node.namespace || 'Cluster scoped'}</p>
      </div>
      <div className="inspector-tabs" role="tablist" aria-label="Resource details" aria-orientation="horizontal">
        {tabs.map((tab) => (
          <button
            id={`tab-${tab.id}`}
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={selectedTab === tab.id}
            aria-controls={`panel-${tab.id}`}
            tabIndex={selectedTab === tab.id ? 0 : -1}
            className={selectedTab === tab.id ? 'active' : ''}
            onClick={() => setActiveTab(tab.id)}
            onKeyDown={handleTabKeyDown}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <div
        className="inspector-tab-content"
        id={`panel-${selectedTab}`}
        role="tabpanel"
        aria-labelledby={`tab-${selectedTab}`}
        tabIndex={0}
      >
        {selectedTab === 'overview' && (
          <div className="inspector-section-stack">
            <dl className="detail-list">
              <div><dt>Kind</dt><dd>{node.kind}</dd></div>
              <div><dt>Name</dt><dd>{node.name}</dd></div>
              <div><dt>Namespace</dt><dd>{node.scope === 'unknown' ? 'Scope unknown' : node.namespace || 'Cluster scoped'}</dd></div>
              {declaredResource && (
                <div><dt>API version</dt><dd>{declaredResource.apiVersion}</dd></div>
              )}
              <div><dt>Provenance</dt><dd>{node.provenance}</dd></div>
              {source && (
                <div>
                  <dt>Source</dt>
                  <dd>{source.file}:{source.line}</dd>
                </div>
              )}
              {node.replicas !== undefined && (
                <div><dt>Replicas</dt><dd>{node.replicas}</dd></div>
              )}
            </dl>
            <section className="inspector-section">
              <h3>Labels</h3>
              <LabelChips labels={node.labels} />
            </section>
            <section className="inspector-section">
              <h3>Annotations</h3>
              <LabelChips labels={annotations} emptyLabel="No annotations" />
            </section>
            {node.containers.length > 0 && (
              <section className="inspector-section">
                <h3>Containers</h3>
                <div className="container-cards">
                  {node.containers.map((container, index) => (
                    <div className="container-detail" key={`${container.name}-${index}`}>
                      <strong>{container.name || 'Unnamed container'}</strong>
                      <code>{container.image || 'No image declared'}</code>
                      <span>{formatPorts(container.ports)}</span>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
        {selectedTab === 'configuration' && (
          <section className="yaml-inspector" aria-label="Redacted configuration">
            <pre><code>{YAML.stringify(configuration)}</code></pre>
          </section>
        )}
        {selectedTab === 'relationships' && (
          <RelationshipList node={node} relationships={graph.edges} />
        )}
        {selectedTab === 'yaml' && (
          <section className="yaml-inspector">
            {node.synthetic ? (
              <div className="derived-note">
                <Braces size={18} aria-hidden="true" />
                <p>
                  This expected {node.kind} is derived from its parent resource.
                  It has no independent YAML object in the source.
                </p>
              </div>
            ) : redactedRaw ? (
              <pre><code>{YAML.stringify(redactedRaw)}</code></pre>
            ) : (
              <p className="muted-copy">No declared YAML object is available for this node.</p>
            )}
          </section>
        )}
        {selectedTab === 'explanation' && (
          <section className="explanation-panel">
            <span className="eyebrow">Concept</span>
            <h3>{explanation.kind}</h3>
            {explanation.summary && <p>{explanation.summary}</p>}
            <p>{explanation.explanation}</p>
            <div className="provenance-note">
              {node.provenance === 'expected'
                ? 'Expected means derived from configuration. It is not observed cluster state.'
                : 'Declared means this resource appears explicitly in the local YAML source.'}
            </div>
          </section>
        )}
      </div>
    </>
  )
}

function EdgeInspector({ relationship }: { relationship: ResourceRelationship }) {
  const graph = useWorkspaceStore(selectDisplayedGraph)
  const selectNode = useWorkspaceStore((state) => state.selectNode)
  const source = graph.nodes.find((node) => node.id === relationship.source)
  const target = graph.nodes.find((node) => node.id === relationship.target)

  return (
    <div className="edge-inspector">
      <div className="inspector-heading">
        <span className="eyebrow">Relationship</span>
        <h2>{relationship.type}</h2>
        <p>{relationship.label}</p>
      </div>
      <div className="edge-route">
        <button type="button" onClick={() => source && selectNode(source.id)}>
          <span>Source</span>
          <strong>{source ? `${source.kind} · ${source.name}` : relationship.source}</strong>
        </button>
        <ArrowUpRight size={17} aria-hidden="true" />
        <button type="button" onClick={() => target && selectNode(target.id)}>
          <span>Target</span>
          <strong>{target ? `${target.kind} · ${target.name}` : relationship.target}</strong>
        </button>
      </div>
      {relationship.matchedLabels && (
        <section className="inspector-section">
          <h3>Matched labels</h3>
          <LabelChips labels={relationship.matchedLabels} />
        </section>
      )}
      <section className="inspector-section">
        <h3>Why this relationship exists</h3>
        <p className="body-copy">{relationship.explanation}</p>
      </section>
      {relationship.type !== 'observed' && (
        <div className="provenance-note">
          Derived statically from local YAML. No cluster traffic or runtime state is observed.
        </div>
      )}
    </div>
  )
}

export function Inspector() {
  const graph = useWorkspaceStore(selectDisplayedGraph)
  const resources = useWorkspaceStore(
    (state) => state.lastValidAnalysis?.resources,
  )
  const selectedNodeId = useWorkspaceStore((state) => state.selectedNodeId)
  const selectedEdgeId = useWorkspaceStore((state) => state.selectedEdgeId)
  const clearSelection = useWorkspaceStore((state) => state.clearSelection)
  const node = graph.nodes.find((candidate) => candidate.id === selectedNodeId)
  const edge = graph.edges.find((candidate) => candidate.id === selectedEdgeId)

  return (
    <aside className="inspector" aria-label="Selection inspector">
      {(node || edge) && (
        <button
          className="icon-button compact inspector-close"
          type="button"
          onClick={clearSelection}
          aria-label="Close inspector"
          title="Close inspector"
        >
          <X size={15} aria-hidden="true" />
        </button>
      )}
      {node ? (
        <NodeInspector
          key={node.id}
          node={node}
          declaredResource={resources?.find(
            (resource) => resource.id === (node.resourceId ?? node.id),
          )}
        />
      ) : edge ? (
        <EdgeInspector relationship={edge} />
      ) : (
        <div className="inspector-empty">
          <MousePointer2 size={24} aria-hidden="true" />
          <h2>Inspect a resource</h2>
          <p>Select a graph node, relationship, or explorer item to see its source-derived details.</p>
          <span>
            <FileQuestion size={14} aria-hidden="true" />
            Expected resources are never presented as observed.
          </span>
        </div>
      )}
    </aside>
  )
}
