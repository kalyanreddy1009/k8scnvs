// SPDX-License-Identifier: AGPL-3.0-only
import { cleanup, render, screen } from '@testing-library/react'
import { ReactFlowProvider } from '@xyflow/react'
import type { ComponentProps } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import type { ResourceNode } from '../core'
import { DiagramDetailContext } from './diagramDetail'
import { ResourceNodeView } from './ResourceNodeView'

afterEach(() => cleanup())

const deployment: ResourceNode = {
  id: '/Deployment/shop/web', kind: 'Deployment', name: 'web', namespace: 'shop', scope: 'namespaced',
  category: 'workload', provenance: 'declared', labels: {}, containers: [{ name: 'app', image: 'nginx:1.27', ports: [] }],
  replicas: 1, synthetic: false,
}

function nodeView(selected = false, resource = deployment) {
  const props = { id: resource.id, data: { resource }, selected } as unknown as ComponentProps<typeof ResourceNodeView>
  return <ReactFlowProvider><ResourceNodeView {...props} /></ReactFlowProvider>
}

describe('ResourceNodeView full detail', () => {
  it('keeps the kind and name as the accessible text and draws its connection points', () => {
    const view = render(nodeView())
    expect(screen.getByText('Deployment', { exact: false })).not.toBeNull()
    expect(screen.getByText('web', { exact: false, selector: '.resource-node-name' })).not.toBeNull()
    expect(view.container.querySelectorAll('.resource-handle')).toHaveLength(2)
  })
})

describe('ResourceNodeView far detail', () => {
  const far = (selected = false) => (
    <DiagramDetailContext value="far">{nodeView(selected)}</DiagramDetailContext>
  )

  const shown = (container: HTMLElement) => container.querySelector('.far-name')?.textContent
  const said = (container: HTMLElement) => container.querySelector('.is-far > .visually-hidden')?.textContent

  it('shows the name and tells screen readers what the full card tells them', () => {
    const { container } = render(far())
    expect(shown(container)).toBe('web')
    expect(said(container)).toBe('Deployment declared web shop')
  })

  it('keeps the end of an expected Pod, which tells it from the others', () => {
    const pod: ResourceNode = { ...deployment, kind: 'Pod', name: 'web · expected Pod 12', provenance: 'expected' }
    const { container } = render(<DiagramDetailContext value="far">{nodeView(false, pod)}</DiagramDetailContext>)
    expect([...container.querySelectorAll('.far-name > span')].map((part) => part.textContent)).toEqual(['web', 'Pod 12'])
    expect(said(container)).toBe('Pod expected web · expected Pod 12 shop')
  })

  it('keeps its connection points, and draws no titles or container list', () => {
    const { container } = render(far())
    expect(container.querySelector('.resource-node.is-far')!.classList.contains('workload')).toBe(true)
    expect(container.querySelectorAll('.react-flow__handle')).toHaveLength(2)
    expect(container.querySelectorAll('[title]')).toHaveLength(0)
    expect(container.querySelector('.node-container-list')).toBeNull()
  })

  it('still says that a resource is missing', () => {
    const missing: ResourceNode = { ...deployment, missing: { kind: 'ConfigMap', name: 'web-config' } }
    const { container } = render(<DiagramDetailContext value="far">{nodeView(false, missing)}</DiagramDetailContext>)
    expect(said(container)).toBe('Missing ConfigMap declared web-config not found in this project')
    expect(container.querySelector('.far-missing')).not.toBeNull()
  })

  it('marks a selected card so it can be found when zoomed out', () => {
    const view = render(far(true))
    expect(view.container.querySelector('.resource-node.is-far.selected')).not.toBeNull()
  })
})
