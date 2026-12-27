// SPDX-License-Identifier: AGPL-3.0-only
import { memo, useId, useMemo } from 'react'
import type { CSSProperties } from 'react'
import { Folder, TriangleAlert } from 'lucide-react'
import type { ResourceCategory, ResourceGraph } from '../core'
import { categoryIcons } from './resourceCategories'
import { projectMap } from './projectMap'
import type { MapFolder, MapPlace } from './projectMap'
import '../styles/project-map.css'

const MAX_CATEGORY_ENTRIES = 4
const ARRIVING_SLABS = 24

const CATEGORY_NAMES: Record<ResourceCategory, { singular: string; plural: string }> = {
  workload: { singular: 'workload', plural: 'workloads' },
  network: { singular: 'network resource', plural: 'network resources' },
  storage: { singular: 'storage resource', plural: 'storage resources' },
  configuration: { singular: 'configuration resource', plural: 'configuration resources' },
  security: { singular: 'security resource', plural: 'security resources' },
  infrastructure: { singular: 'infrastructure resource', plural: 'infrastructure resources' },
  unknown: { singular: 'unknown resource', plural: 'unknown resources' },
}

type Props = {
  graph: ResourceGraph
  onOpen: (namespace: string) => void
  onShowAll: () => void
}

function countText(count: number, singular: string, plural: string): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? singular : plural}`
}

function problemsText(errors: number, warnings: number): string {
  const parts = [
    errors > 0 ? countText(errors, 'error', 'errors') : '',
    warnings > 0 ? countText(warnings, 'warning', 'warnings') : '',
  ].filter(Boolean)
  return parts.join(', ')
}

function sumOf(places: MapPlace[], pick: (place: MapPlace) => number): number {
  return places.reduce((total, place) => total + pick(place), 0)
}

function CategoryEntries({ categories }: { categories: MapPlace['categories'] }) {
  const shown = categories.slice(0, MAX_CATEGORY_ENTRIES)
  const hidden = categories.length - shown.length
  return (
    <span className="map-categories">
      {shown.map(({ category, count }) => {
        const Icon = categoryIcons[category]
        const names = CATEGORY_NAMES[category]
        return (
          <span key={category} className={`map-category ${category}`}>
            <Icon size={13} aria-hidden="true" />
            <span aria-hidden="true">{count.toLocaleString('en-US')}</span>
            <span className="visually-hidden">{countText(count, names.singular, names.plural)}</span>
          </span>
        )
      })}
      {hidden > 0 && (
        <span className="map-category-more">
          <span aria-hidden="true">+{hidden}</span>
          <span className="visually-hidden">{countText(hidden, 'more category', 'more categories')}</span>
        </span>
      )}
    </span>
  )
}

function CategoryBar({ categories }: { categories: MapPlace['categories'] }) {
  return (
    <span className="map-bar" aria-hidden="true">
      {categories.map(({ category, count }) => (
        <span key={category} className={`map-bar-segment ${category}`} style={{ flexGrow: count }} />
      ))}
    </span>
  )
}

function PlaceCard({ place, index, onOpen }: { place: MapPlace; index: number; onOpen: (namespace: string) => void }) {
  const name = place.namespace || 'Cluster scoped'
  const hasErrors = place.errors > 0
  const hasProblems = hasErrors || place.warnings > 0
  const meta = [
    countText(place.resources, 'resource', 'resources'),
    place.pods > 0 ? countText(place.pods, 'Pod', 'Pods') : '',
  ].filter(Boolean).join(' · ')
  const classes = ['map-place', index < ARRIVING_SLABS ? 'is-arriving' : '', hasErrors ? 'has-errors' : '']
    .filter(Boolean).join(' ')
  return (
    <li>
      <button
        type="button"
        className={classes}
        data-namespace={place.namespace}
        style={{ '--order': index } as CSSProperties}
        onClick={() => onOpen(place.namespace)}
      >
        <span className="map-place-name" title={name}>{name}</span>
        <span className="map-place-meta">{meta}</span>
        <CategoryBar categories={place.categories} />
        <CategoryEntries categories={place.categories} />
        {hasProblems && (
          <span className={`map-problems ${hasErrors ? 'is-error' : 'is-warning'}`}>
            <TriangleAlert size={13} aria-hidden="true" />
            <span>{problemsText(place.errors, place.warnings)}</span>
          </span>
        )}
      </button>
    </li>
  )
}

function FolderSection({ folder, onOpen }: { folder: MapFolder; onOpen: (namespace: string) => void }) {
  const headingId = useId()
  const namespaces = folder.places.filter((place) => place.namespace !== '').length
  const resources = sumOf(folder.places, (place) => place.resources)
  const pods = sumOf(folder.places, (place) => place.pods)
  const counts = [
    countText(namespaces, 'namespace', 'namespaces'),
    countText(resources, 'resource', 'resources'),
    pods > 0 ? countText(pods, 'Pod', 'Pods') : '',
  ].filter(Boolean).join(' · ')
  return (
    <section className="project-map-folder" aria-labelledby={folder.name ? headingId : undefined}>
      <div className="project-map-folder-head">
        {folder.name && (
          <h2 id={headingId} className="project-map-folder-title">
            <Folder size={15} aria-hidden="true" />
            <span>{folder.name}</span>
          </h2>
        )}
        <span className="project-map-folder-meta">{counts}</span>
      </div>
      <ul className="map-places">
        {folder.places.map((place, index) => (
          <PlaceCard key={place.namespace} place={place} index={index} onOpen={onOpen} />
        ))}
      </ul>
    </section>
  )
}

function ProjectMapViewComponent({ graph, onOpen, onShowAll }: Props) {
  const folders = useMemo(() => projectMap(graph), [graph])
  const places = folders.flatMap((folder) => folder.places)
  const namespaces = places.filter((place) => place.namespace !== '').length
  const resources = sumOf(places, (place) => place.resources)
  const pods = sumOf(places, (place) => place.pods)
  const summary = [
    countText(namespaces, 'namespace', 'namespaces'),
    countText(resources, 'resource', 'resources'),
    countText(pods, 'Pod', 'Pods'),
  ].join(', ')

  return (
    <div className="project-map">
      <div className="project-map-head">
        <span className="project-map-summary">{summary}</span>
        <button type="button" className="button secondary compact-button" data-show-all onClick={onShowAll}>
          Show everything at once
        </button>
      </div>
      {folders.map((folder) => (
        <FolderSection key={folder.name} folder={folder} onOpen={onOpen} />
      ))}
    </div>
  )
}

export const ProjectMapView = memo(ProjectMapViewComponent)
