// SPDX-License-Identifier: AGPL-3.0-only
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ResourceCategory, ResourceGraph, ResourceNode } from '../core'
import { ProjectMapView } from './ProjectMapView'

afterEach(() => cleanup())

function node(id: string, namespace: string, category: ResourceCategory, file: string, extra: Partial<ResourceNode> = {}): ResourceNode {
  return {
    id,
    kind: 'Deployment',
    name: id,
    namespace,
    scope: 'namespaced',
    category,
    provenance: 'declared',
    labels: {},
    containers: [],
    synthetic: false,
    source: { file, document: 0, line: 1, column: 1 },
    ...extra,
  }
}

function graphOf(nodes: ResourceNode[], diagnostics: ResourceGraph['diagnostics'] = []): ResourceGraph {
  return { nodes, edges: [], diagnostics }
}

function renderMap(graph: ResourceGraph) {
  const onOpen = vi.fn()
  const onShowAll = vi.fn()
  render(<ProjectMapView graph={graph} onOpen={onOpen} onShowAll={onShowAll} />)
  return { onOpen, onShowAll }
}

function placeButton(name: string): HTMLElement {
  const button = screen.getByRole('button', { name: new RegExp(`^${name}`) })
  expect(button.tagName).toBe('BUTTON')
  return button
}

describe('ProjectMapView', () => {
  it('shows the head line with singular and plural forms and the show-all button', () => {
    const { onShowAll } = renderMap(graphOf([
      node('a', 'shop', 'workload', 'clusters/c1/a.yaml'),
      node('b', 'ops', 'network', 'clusters/c2/b.yaml'),
      node('p', 'ops', 'workload', 'clusters/c2/p.yaml', { kind: 'Pod', provenance: 'expected' }),
    ]))

    expect(screen.getByText('2 namespaces, 2 resources, 1 Pod')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Show everything at once' }))
    expect(onShowAll).toHaveBeenCalledTimes(1)
  })

  it('uses plural forms in the head line when there are many namespaces and Pods', () => {
    const nodes = Array.from({ length: 1020 }, (_, index) => node(`p${index}`, `ns${index % 40}`, 'workload', 'a.yaml', {
      kind: 'Pod',
      provenance: 'observed',
    }))
    renderMap(graphOf(nodes))

    expect(screen.getByText('40 namespaces, 0 resources, 1,020 Pods')).toBeTruthy()
  })

  it('opens the namespace of the place that was pressed', () => {
    const { onOpen } = renderMap(graphOf([
      node('a', 'shop', 'workload', 'clusters/c1/a.yaml'),
      node('b', 'ops', 'network', 'clusters/c1/b.yaml'),
    ]))

    fireEvent.click(placeButton('ops'))
    expect(onOpen).toHaveBeenCalledWith('ops')
  })

  it('shows the cluster-wide place with its name and no Pods line when there are none', () => {
    renderMap(graphOf([
      node('ns', '', 'infrastructure', 'clusters/c1/ns.yaml', { kind: 'Namespace', scope: 'cluster' }),
      node('a', 'shop', 'workload', 'clusters/c1/a.yaml'),
    ]))

    const clusterWide = placeButton('Cluster scoped')
    expect(within(clusterWide).getByText('1 resource')).toBeTruthy()
    expect(within(clusterWide).queryByText(/Pod/)).toBeNull()
    expect(within(clusterWide).getByTitle('Cluster scoped')).toBeTruthy()
  })

  it('names each category entry in words and shows "+2" for the categories beyond four', () => {
    renderMap(graphOf([
      node('a', 'shop', 'workload', 'x/a.yaml'),
      node('b', 'shop', 'network', 'x/b.yaml'),
      node('c', 'shop', 'storage', 'x/c.yaml'),
      node('d', 'shop', 'configuration', 'x/d.yaml'),
      node('e', 'shop', 'security', 'x/e.yaml'),
      node('f', 'shop', 'infrastructure', 'x/f.yaml'),
    ]))

    const shop = placeButton('shop')
    expect(within(shop).getByText('1 workload')).toBeTruthy()
    expect(within(shop).getByText('+2')).toBeTruthy()
  })

  it('uses the plural category name for counts above one', () => {
    renderMap(graphOf([
      node('a', 'shop', 'workload', 'x/a.yaml'),
      node('b', 'shop', 'workload', 'x/b.yaml'),
    ]))

    expect(within(placeButton('shop')).getByText('2 workloads')).toBeTruthy()
  })

  it('shows the problems line only when the place has errors or warnings', () => {
    renderMap(graphOf(
      [
        node('a', 'shop', 'workload', 'x/a.yaml'),
        node('b', 'ops', 'workload', 'x/b.yaml'),
      ],
      [
        { id: 'e1', severity: 'error', message: 'bad', resourceId: 'a' },
        { id: 'e2', severity: 'error', message: 'bad', resourceId: 'a' },
        { id: 'w1', severity: 'warning', message: 'meh', resourceId: 'a' },
      ],
    ))

    expect(within(placeButton('shop')).getByText('2 errors, 1 warning')).toBeTruthy()
    expect(within(placeButton('ops')).queryByText(/error|warning/)).toBeNull()
  })

  it('activates a place from the keyboard through its native button', () => {
    const { onOpen } = renderMap(graphOf([node('a', 'shop', 'workload', 'x/a.yaml')]))

    const button = placeButton('shop')
    button.focus()
    expect(document.activeElement).toBe(button)
    fireEvent.click(button)
    expect(onOpen).toHaveBeenCalledWith('shop')
  })

  it('shows a heading per folder, and none when the only folder has no name', () => {
    renderMap(graphOf([
      node('a', 'shop', 'workload', 'clusters/c1/a.yaml'),
      node('b', 'ops', 'workload', 'clusters/c2/b.yaml'),
    ]))

    expect(screen.getByRole('heading', { level: 2, name: 'c1' })).toBeTruthy()
    expect(screen.getByRole('heading', { level: 2, name: 'c2' })).toBeTruthy()
  })

  it('has no folder heading when the only folder is unnamed', () => {
    renderMap(graphOf([
      node('a', 'shop', 'workload', 'proj/a.yaml'),
      node('b', 'ops', 'workload', 'proj/b.yaml'),
    ]))

    expect(screen.queryByRole('heading', { level: 2 })).toBeNull()
    expect(screen.getAllByRole('button', { name: /resource/ })).toHaveLength(2)
  })
})
