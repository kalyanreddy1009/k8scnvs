// SPDX-License-Identifier: AGPL-3.0-only
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { analyzeManifest } from '../core'
import { useWorkspaceStore } from '../store/workspace'
import { Inspector } from './Inspector'

const SECRET_DATA_VALUE = 'ZGtjLWZha2Utc2VjcmV0LTczOTIx'
const SECRET_STRING_VALUE = 'plain-fake-token-9f27c4'

const SECRET_MANIFEST = `apiVersion: v1
kind: Secret
metadata:
  name: registry-credentials
  namespace: security-lab
  labels:
    app: registry
data:
  password: ${SECRET_DATA_VALUE}
stringData:
  token: ${SECRET_STRING_VALUE}
`

const SELECTOR_MANIFEST = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
  namespace: shop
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
---
apiVersion: v1
kind: Service
metadata:
  name: web
  namespace: shop
spec:
  selector:
    app: web
  ports:
    - port: 80
`

let previousState: ReturnType<typeof useWorkspaceStore.getState>

beforeEach(() => {
  previousState = useWorkspaceStore.getState()
})

afterEach(() => {
  cleanup()
  useWorkspaceStore.setState(previousState, true)
})

function loadAnalysis(source: string, fileName: string) {
  const analysis = analyzeManifest(source, fileName)
  expect(analysis.valid).toBe(true)
  useWorkspaceStore.setState({
    currentAnalysis: analysis,
    lastValidAnalysis: analysis,
    selectedNodeId: null,
    selectedEdgeId: null,
  })
  return analysis
}

describe('Inspector', () => {
  it('redacts Secret values in YAML and shows declared metadata in Overview', () => {
    const analysis = loadAnalysis(SECRET_MANIFEST, 'manifests/secret.yaml')
    const secret = analysis.graph.nodes.find(
      (node) => node.kind === 'Secret' && node.provenance === 'declared',
    )
    if (!secret) throw new Error('Expected the analyzed Secret node')
    expect(JSON.stringify(analysis.resources[0]?.raw)).toContain(SECRET_DATA_VALUE)
    expect(JSON.stringify(analysis.resources[0]?.raw)).toContain(SECRET_STRING_VALUE)

    useWorkspaceStore.setState({ selectedNodeId: secret.id })
    render(<Inspector />)
    const inspector = screen.getByRole('complementary', {
      name: 'Selection inspector',
    })

    fireEvent.click(within(inspector).getByRole('tab', { name: 'YAML' }))
    const yamlPanel = within(inspector).getByRole('tabpanel')
    expect(inspector).not.toHaveTextContent(SECRET_DATA_VALUE)
    expect(inspector).not.toHaveTextContent(SECRET_STRING_VALUE)
    expect(yamlPanel.textContent?.match(/••••••/g)).toHaveLength(2)
    expect(yamlPanel).toHaveTextContent('kind: Secret')
    expect(yamlPanel).toHaveTextContent('name: registry-credentials')
    expect(yamlPanel).toHaveTextContent('namespace: security-lab')
    expect(yamlPanel).toHaveTextContent('app: registry')

    fireEvent.click(within(inspector).getByRole('tab', { name: 'Overview' }))
    const overview = within(inspector).getByRole('tabpanel')
    for (const label of ['Kind', 'Name', 'Namespace', 'API version', 'Provenance']) {
      expect(within(overview).getByText(label)).toBeVisible()
    }
    for (const value of [
      'Secret',
      'registry-credentials',
      'security-lab',
      'v1',
      'declared',
    ]) {
      expect(within(overview).getByText(value)).toBeVisible()
    }
  })

  it('shows selector evidence, endpoints, and static provenance for a selected edge', () => {
    const analysis = loadAnalysis(SELECTOR_MANIFEST, 'manifests/selector.yaml')
    const selectorEdge = analysis.graph.edges.find((edge) => edge.type === 'selector')
    if (!selectorEdge) throw new Error('Expected a Service selector edge')
    const source = analysis.graph.nodes.find((node) => node.id === selectorEdge.source)
    const target = analysis.graph.nodes.find((node) => node.id === selectorEdge.target)
    if (!source || !target) throw new Error('Expected both selector edge endpoints')

    useWorkspaceStore.setState({ selectedEdgeId: selectorEdge.id })
    render(<Inspector />)
    const inspector = screen.getByRole('complementary', {
      name: 'Selection inspector',
    })

    expect(
      within(inspector).getByRole('heading', { level: 2, name: 'selector' }),
    ).toBeVisible()
    expect(within(inspector).getByText(selectorEdge.label)).toBeVisible()
    expect(within(inspector).getByRole('heading', { name: 'Matched labels' })).toBeVisible()
    expect(within(inspector).getByText('app=web')).toBeVisible()
    expect(within(inspector).getByRole('button', { name: /Source/ })).toHaveTextContent(
      `${source.kind} · ${source.name}`,
    )
    expect(within(inspector).getByRole('button', { name: /Target/ })).toHaveTextContent(
      `${target.kind} · ${target.name}`,
    )
    expect(within(inspector).getByText(selectorEdge.explanation)).toBeVisible()
    expect(
      within(inspector).getByText(
        'Derived statically from local YAML. No cluster traffic or runtime state is observed.',
      ),
    ).toBeVisible()
  })
})
