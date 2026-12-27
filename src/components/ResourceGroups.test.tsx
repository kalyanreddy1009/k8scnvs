// SPDX-License-Identifier: AGPL-3.0-only
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { analyzeManifest } from '../core'
import { selectDisplayedGraph, useWorkspaceStore } from '../store/workspace'
import { ResourceGroups } from './ResourceGroups'

const initialState = useWorkspaceStore.getState()

afterEach(() => {
  cleanup()
  useWorkspaceStore.setState(initialState, true)
})

/** ConfigMaps alternate between two namespaces, so there are two groups. */
function manifest(count: number): string {
  return Array.from({ length: count }, (_, index) => `apiVersion: v1
kind: ConfigMap
metadata:
  name: item-${index}
  namespace: ${index % 2 === 0 ? 'web' : 'tools'}
data:
  mode: test
`).join('---\n')
}

function loadProject(count: number) {
  const analysis = analyzeManifest(manifest(count), 'project.yaml')
  expect(analysis.valid).toBe(true)
  useWorkspaceStore.setState({
    currentAnalysis: analysis,
    lastValidAnalysis: analysis,
    selectedNodeId: null,
    selectedEdgeId: null,
  })
  return selectDisplayedGraph(useWorkspaceStore.getState())
}

const toggles = (container: HTMLElement) => [...container.querySelectorAll<HTMLButtonElement>('.resource-group-toggle')]
const rowCount = (container: HTMLElement) => container.querySelectorAll('.resource-row').length

describe('ResourceGroups for a small project', () => {
  it('shows open groups with rows and no toggle buttons', () => {
    loadProject(3)
    const { container } = render(<ResourceGroups />)

    expect(toggles(container)).toHaveLength(0)
    expect(rowCount(container)).toBe(3)
  })
})

describe('ResourceGroups for a large project', () => {
  it('starts with closed groups that show their counts and no rows', () => {
    const nodes = loadProject(201).nodes
    expect(nodes).toHaveLength(201)
    const { container } = render(<ResourceGroups />)

    const buttons = toggles(container)
    expect(buttons).toHaveLength(2)
    expect(buttons.every((button) => button.getAttribute('aria-expanded') === 'false')).toBe(true)
    expect(buttons.map((button) => button.querySelector('.resource-group-count')?.textContent)).toEqual(['100', '101'])
    expect(rowCount(container)).toBe(0)
  })

  it('shows the rows of a group when it is opened', () => {
    loadProject(201)
    const { container } = render(<ResourceGroups />)

    fireEvent.click(toggles(container)[0]!)

    expect(toggles(container)[0]!.getAttribute('aria-expanded')).toBe('true')
    expect(rowCount(container)).toBe(100)
  })

  it('opens the group of a resource selected in the store', () => {
    const nodes = loadProject(201).nodes
    const { container } = render(<ResourceGroups />)
    const target = nodes.find((node) => node.name === 'item-2')!

    act(() => useWorkspaceStore.getState().selectNode(target.id))

    const openToggle = toggles(container).find((button) => button.getAttribute('aria-expanded') === 'true')
    expect(openToggle?.textContent).toContain('web')
    expect(container.querySelector('.resource-row.selected')?.textContent).toContain('item-2')
  })

  it('keeps a group closed after the user closes it, through an unrelated store change', () => {
    loadProject(201)
    const { container } = render(<ResourceGroups />)
    fireEvent.click(toggles(container)[0]!)
    fireEvent.click(toggles(container)[0]!)

    act(() => useWorkspaceStore.setState({ projectName: 'Renamed project' }))

    expect(toggles(container)[0]!.getAttribute('aria-expanded')).toBe('false')
    expect(rowCount(container)).toBe(0)
  })

  it('drops the open state when the project id changes', () => {
    loadProject(201)
    const { container } = render(<ResourceGroups />)
    fireEvent.click(toggles(container)[0]!)

    act(() => useWorkspaceStore.setState({ projectId: 'another-project' }))

    expect(toggles(container).every((button) => button.getAttribute('aria-expanded') === 'false')).toBe(true)
  })

  it('opens the groups with matches while searching and stops at 200 rows with a message', async () => {
    loadProject(201)
    const { container } = render(<ResourceGroups />)

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'ConfigMap' } })

    expect(await screen.findByText('Showing the first 200 of 201 matches. Type more to narrow it down.')).toBeTruthy()
    expect(toggles(container).every((button) => button.getAttribute('aria-expanded') === 'true')).toBe(true)
    expect(rowCount(container)).toBe(200)
  })

  it('returns to the user own open state when the search is cleared', async () => {
    loadProject(201)
    const { container } = render(<ResourceGroups />)
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'ConfigMap' } })
    await screen.findByText(/Showing the first 200/)

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } })

    expect(await screen.findByText('201')).toBeTruthy()
    expect(toggles(container).every((button) => button.getAttribute('aria-expanded') === 'false')).toBe(true)
    expect(rowCount(container)).toBe(0)
  })
})

/** Four kinds spread over three namespaces. */
function namespacedManifest(count: number): string {
  const kinds = ['ConfigMap', 'Secret', 'Service', 'Deployment']
  const places = ['ns-10', 'ns-2', 'ns-1']
  return Array.from({ length: count }, (_, index) => {
    const kind = kinds[index % kinds.length]!
    const namespace = `  namespace: ${places[index % places.length]}\n`
    const spec = kind === 'Deployment' ? 'spec:\n  replicas: 3\n  selector:\n    matchLabels:\n      app: item\n  template:\n    metadata:\n      labels:\n        app: item\n    spec:\n      containers:\n        - name: app\n          image: nginx\n' : ''
    return `apiVersion: ${kind === 'Deployment' ? 'apps/v1' : 'v1'}
kind: ${kind}
metadata:
  name: item-${index}
${namespace}${spec}`
  }).join('---\n')
}

function loadNamespaced(count: number) {
  const analysis = analyzeManifest(namespacedManifest(count), 'project.yaml')
  expect(analysis.valid).toBe(true)
  useWorkspaceStore.setState({
    currentAnalysis: analysis,
    lastValidAnalysis: analysis,
    selectedNodeId: null,
    selectedEdgeId: null,
  })
  return selectDisplayedGraph(useWorkspaceStore.getState())
}

describe('ResourceGroups grouping for a large project', () => {
  it('groups by namespace only, in natural order (ns-2 before ns-10)', () => {
    loadNamespaced(240)
    const { container } = render(<ResourceGroups />)

    const names = toggles(container).map((button) => button.querySelector('.resource-group-name')?.textContent)
    expect(names).toEqual(['ns-1', 'ns-2', 'ns-10'])
  })

  it('names each row with its kind in the second line', () => {
    loadNamespaced(240)
    const { container } = render(<ResourceGroups />)
    const ns1 = toggles(container).find((button) => button.querySelector('.resource-group-name')?.textContent === 'ns-1')!

    fireEvent.click(ns1)

    const metas = [...container.querySelectorAll('.resource-row-meta')].map((meta) => meta.textContent ?? '')
    expect(metas.every((meta) => /^[A-Za-z]+ · /.test(meta))).toBe(true)
    expect(metas.some((meta) => meta.startsWith('Deployment · ') && meta.endsWith('3 replicas'))).toBe(true)
  })

  it('keeps the small project layout with no kind in the second line', () => {
    loadProject(3)
    const { container } = render(<ResourceGroups />)

    const metas = [...container.querySelectorAll('.resource-row-meta')].map((meta) => meta.textContent ?? '')
    expect(metas.some((meta) => meta.startsWith('ConfigMap · '))).toBe(false)
  })
})
