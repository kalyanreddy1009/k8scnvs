// SPDX-License-Identifier: AGPL-3.0-only
import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { analyzeManifest } from '../core'
import { useWorkspaceStore } from '../store/workspace'
import { Inspector } from './Inspector'

const previousState = useWorkspaceStore.getState()

afterEach(() => {
  useWorkspaceStore.setState(previousState, true)
})

describe('M1.14 standard ARIA inspector tabs', () => {
  it('uses roving tabindex and Arrow/Home/End keyboard navigation', () => {
    const analysis = analyzeManifest(`apiVersion: v1
kind: ConfigMap
metadata:
  name: settings
data:
  app: enabled
---
apiVersion: v1
kind: Pod
metadata:
  name: app
spec:
  containers:
    - name: app
      image: nginx:1.27
  volumes:
    - name: settings
      configMap:
        name: settings
`)
    const node = analysis.graph.nodes[0]!
    useWorkspaceStore.setState({
      currentAnalysis: analysis,
      lastValidAnalysis: analysis,
      selectedNodeId: node.id,
      selectedEdgeId: null,
    })
    render(<Inspector />)

    const overview = screen.getByRole('tab', { name: 'Overview' })
    const configuration = screen.getByRole('tab', { name: 'Configuration' })
    const relationships = screen.getByRole('tab', { name: 'Relationships' })
    const yaml = screen.getByRole('tab', { name: 'YAML' })
    const explanation = screen.getByRole('tab', { name: 'Explanation' })

    expect(overview).toHaveAttribute('tabindex', '0')
    expect(relationships).toHaveAttribute('tabindex', '-1')
    overview.focus()
    fireEvent.keyDown(overview, { key: 'ArrowRight' })
    expect(configuration).toHaveFocus()
    fireEvent.keyDown(configuration, { key: 'ArrowRight' })
    expect(relationships).toHaveFocus()
    expect(relationships).toHaveAttribute('aria-selected', 'true')
    expect(relationships).toHaveAttribute('tabindex', '0')
    expect(overview).toHaveAttribute('tabindex', '-1')

    fireEvent.keyDown(relationships, { key: 'End' })
    expect(explanation).toHaveFocus()
    fireEvent.keyDown(explanation, { key: 'Home' })
    expect(overview).toHaveFocus()
    fireEvent.keyDown(overview, { key: 'ArrowLeft' })
    expect(explanation).toHaveFocus()
    expect(yaml).toHaveAttribute('tabindex', '-1')
  })
})
