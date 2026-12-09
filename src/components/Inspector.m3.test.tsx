// SPDX-License-Identifier: AGPL-3.0-only
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { analyzeManifest, getKindModule } from '../core'
import { useWorkspaceStore } from '../store/workspace'
import { Inspector } from './Inspector'

let previousState: ReturnType<typeof useWorkspaceStore.getState>

beforeEach(() => {
  previousState = useWorkspaceStore.getState()
})

afterEach(() => {
  cleanup()
  useWorkspaceStore.setState(previousState, true)
})

function selectResource(source: string, predicate: (kind: string, synthetic: boolean) => boolean) {
  const analysis = analyzeManifest(source, 'inspector.yaml')
  const node = analysis.graph.nodes.find((candidate) => predicate(candidate.kind, candidate.synthetic))
  if (!node) throw new Error('Expected inspector fixture node')
  useWorkspaceStore.setState({
    currentAnalysis: analysis,
    lastValidAnalysis: analysis,
    selectedNodeId: node.id,
    selectedEdgeId: null,
  })
  render(<Inspector />)
  return node
}

describe('M3 applicable inspector tabs', () => {
  it('uses registry explanations and hides inapplicable relationship, event, and source tabs', () => {
    selectResource(`apiVersion: v1
kind: ConfigMap
metadata:
  name: settings
  annotations:
    owner: platform
data:
  application.yaml: |
    replicas: 2
`, (kind) => kind === 'ConfigMap')

    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'Overview', 'Configuration', 'YAML', 'Explanation',
    ])
    expect(screen.queryByRole('tab', { name: 'Relationships' })).not.toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: 'Events' })).not.toBeInTheDocument()
    expect(screen.getByText('owner=platform')).toBeVisible()

    fireEvent.click(screen.getByRole('tab', { name: 'Configuration' }))
    expect(screen.getByRole('tabpanel')).toHaveTextContent('application.yaml')
    expect(screen.getByRole('tabpanel')).toHaveTextContent('replicas: 2')

    fireEvent.click(screen.getByRole('tab', { name: 'Explanation' }))
    const configmap = getKindModule('v1', 'ConfigMap')!
    expect(screen.getByRole('tabpanel')).toHaveTextContent(configmap.summary)
    expect(screen.getByRole('tabpanel')).toHaveTextContent(configmap.explanation)
  })

  it('keeps relationships applicable and roving keyboard navigation in display order', () => {
    selectResource(`apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  selector:
    matchLabels:
      app: web
  template:
    metadata:
      labels:
        app: web
    spec:
      containers:
        - name: web
          image: nginx:1.27
---
apiVersion: v1
kind: Service
metadata:
  name: web
spec:
  selector:
    app: web
`, (kind, synthetic) => kind === 'Service' && !synthetic)

    const tabs = screen.getAllByRole('tab')
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      'Overview', 'Configuration', 'Relationships', 'YAML', 'Explanation',
    ])
    const overview = screen.getByRole('tab', { name: 'Overview' })
    const configuration = screen.getByRole('tab', { name: 'Configuration' })
    const relationships = screen.getByRole('tab', { name: 'Relationships' })
    overview.focus()
    fireEvent.keyDown(overview, { key: 'ArrowRight' })
    expect(configuration).toHaveFocus()
    fireEvent.keyDown(configuration, { key: 'ArrowRight' })
    expect(relationships).toHaveFocus()
    expect(relationships).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(relationships, { key: 'End' })
    expect(screen.getByRole('tab', { name: 'Explanation' })).toHaveFocus()
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Explanation' }), { key: 'Home' })
    expect(overview).toHaveFocus()
  })

  it('redacts Secret configuration and embedded annotations everywhere', () => {
    const sentinel = 'm3-inspector-secret-sentinel'
    selectResource(`apiVersion: v1
kind: Secret
metadata:
  name: credentials
  annotations:
    kubectl.kubernetes.io/last-applied-configuration: |
      {"apiVersion":"v1","kind":"Secret","stringData":{"token":"${sentinel}"}}
stringData:
  token: ${sentinel}
`, (kind) => kind === 'Secret')

    expect(document.body).not.toHaveTextContent(sentinel)
    expect(screen.getByText('kubectl.kubernetes.io/last-applied-configuration=••••••')).toBeVisible()
    fireEvent.click(screen.getByRole('tab', { name: 'Configuration' }))
    expect(screen.getByRole('tabpanel')).toHaveTextContent('token: ••••••')
    expect(document.body).not.toHaveTextContent(sentinel)
  })

  it('falls back to Overview when the active tab is no longer applicable', () => {
    selectResource(`apiVersion: v1
kind: ConfigMap
metadata:
  name: settings
data:
  key: value
`, (kind) => kind === 'ConfigMap')
    fireEvent.click(screen.getByRole('tab', { name: 'Configuration' }))
    const analysis = analyzeManifest(`apiVersion: v1
kind: ConfigMap
metadata:
  name: settings
`, 'inspector.yaml')
    act(() => useWorkspaceStore.setState({ currentAnalysis: analysis, lastValidAnalysis: analysis }))

    const overview = screen.getByRole('tab', { name: 'Overview' })
    expect(overview).toHaveAttribute('aria-selected', 'true')
    expect(overview).toHaveAttribute('tabindex', '0')
    expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', 'tab-overview')
  })

  it('does not borrow core kind explanations for a custom API group', () => {
    selectResource(`apiVersion: example.com/v1
kind: ConfigMap
metadata:
  name: custom
`, (kind) => kind === 'ConfigMap')
    fireEvent.click(screen.getByRole('tab', { name: 'Explanation' }))
    expect(screen.getByRole('tabpanel')).not.toHaveTextContent(getKindModule('v1', 'ConfigMap')!.summary)
    expect(screen.getByRole('tabpanel')).toHaveTextContent('This resource is read from the local YAML document')
  })

  it('uses template annotations rather than parent annotations for synthetic resources', () => {
    selectResource(`apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
  annotations:
    owner: deployment
spec:
  replicas: 1
  selector:
    matchLabels:
      app: web
  template:
    metadata:
      labels:
        app: web
      annotations:
        owner: pod-template
    spec:
      containers:
        - name: web
          image: nginx:1.27
`, (kind, synthetic) => kind === 'Pod' && synthetic)

    expect(screen.getByText('owner=pod-template')).toBeVisible()
    expect(screen.queryByText('owner=deployment')).not.toBeInTheDocument()
  })

  it('does not offer an independent YAML tab for synthetic resources', () => {
    selectResource(`apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  replicas: 1
  selector:
    matchLabels:
      app: web
  template:
    metadata:
      labels:
        app: web
    spec:
      containers:
        - name: web
          image: nginx:1.27
`, (kind, synthetic) => kind === 'Pod' && synthetic)

    expect(screen.queryByRole('tab', { name: 'YAML' })).not.toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: 'Configuration' })).not.toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Relationships' })).toBeVisible()
  })
})
