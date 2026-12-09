// SPDX-License-Identifier: AGPL-3.0-only
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { analyzeManifest } from '../core'
import { useWorkspaceStore } from '../store/workspace'
import { DiagnosticsPanel } from './DiagnosticsPanel'

const MISMATCH_MANIFEST = `apiVersion: apps/v1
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
    app: different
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

function serviceWarning(analysis: ReturnType<typeof analyzeManifest>) {
  const warning = analysis.diagnostics.find(
    (diagnostic) =>
      diagnostic.severity === 'warning' &&
      diagnostic.id.startsWith('service-no-matching-pods-'),
  )
  if (!warning) throw new Error('Expected a Service selector warning')
  return warning
}

function renderExpandedPanel() {
  render(<DiagnosticsPanel />)
  const panel = screen.getByRole('region', { name: 'Diagnostics' })
  const toggle = within(panel).getByRole('button', { name: /Diagnostics/ })
  fireEvent.click(toggle)
  expect(toggle).toHaveAttribute('aria-expanded', 'true')
  return { panel, toggle }
}

describe('DiagnosticsPanel', () => {
  it('shows a selector mismatch warning and counts from the displayed graph', () => {
    const analysis = loadAnalysis(MISMATCH_MANIFEST, 'manifests/mismatch.yaml')
    const warning = serviceWarning(analysis)
    const { panel, toggle } = renderExpandedPanel()

    expect(toggle).toHaveTextContent('0 errors')
    expect(toggle).toHaveTextContent('1 warnings')
    expect(within(panel).getByText('warning', { exact: true })).toBeVisible()
    expect(within(panel).getByText(warning.message)).toBeVisible()

    const declared = analysis.graph.nodes.filter(
      (node) => node.provenance === 'declared',
    ).length
    const expected = analysis.graph.nodes.filter(
      (node) => node.provenance === 'expected',
    ).length
    const relationships = analysis.graph.edges.length
    expect({ declared, expected, relationships }).toEqual({
      declared: 2,
      expected: 2,
      relationships: 2,
    })
    expect(within(panel).getByText(`${declared} declared`)).toBeVisible()
    expect(within(panel).getByText(`${expected} expected`)).toBeVisible()
    expect(within(panel).getByText(`${relationships} relationships`)).toBeVisible()
  })

  it('requests the diagnostic source line when its location is activated', () => {
    const analysis = loadAnalysis(MISMATCH_MANIFEST, 'manifests/mismatch.yaml')
    const warning = serviceWarning(analysis)
    const expectedLine = MISMATCH_MANIFEST.split('\n').findIndex(
      (line) => line === 'apiVersion: v1',
    ) + 1
    expect(warning.line).toBe(expectedLine)
    expect(warning.file).toBe('manifests/mismatch.yaml')
    const { panel } = renderExpandedPanel()
    const previousSequence = useWorkspaceStore.getState().revealRequest.sequence

    const locationButton = within(panel).getByRole('button', {
      name: `manifests/mismatch.yaml:${expectedLine}`,
    })
    fireEvent.click(locationButton)

    expect(useWorkspaceStore.getState().revealRequest).toEqual({
      line: expectedLine,
      column: warning.column ?? 1,
      sequence: previousSequence + 1,
    })
  })

  it('shows an explicit clear state for a manifest without diagnostics', () => {
    const analysis = loadAnalysis(
      `apiVersion: v1
kind: ConfigMap
metadata:
  name: feature-flags
  namespace: tools
data:
  mode: test
`,
      'manifests/config.yaml',
    )
    expect(analysis.diagnostics).toEqual([])
    expect(analysis.graph.diagnostics).toEqual([])
    const { panel, toggle } = renderExpandedPanel()

    expect(toggle).toHaveTextContent('0 errors')
    expect(toggle).toHaveTextContent('0 warnings')
    expect(
      within(panel).getByText(
        'No source or graph diagnostics for the current manifest.',
      ),
    ).toBeVisible()
    expect(within(panel).getByText('1 declared')).toBeVisible()
    expect(within(panel).getByText('0 expected')).toBeVisible()
    expect(within(panel).getByText('0 relationships')).toBeVisible()
  })
})
