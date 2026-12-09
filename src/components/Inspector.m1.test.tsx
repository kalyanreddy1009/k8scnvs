// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { analyzeManifest } from '../core'
import { useWorkspaceStore } from '../store/workspace'
import { Inspector } from './Inspector'

const previousState = useWorkspaceStore.getState()
const SECRET = 'm1-inspector-sensitive-sentinel'

afterEach(() => {
  useWorkspaceStore.setState(previousState, true)
})

describe('M1.1 rendered inspector redaction', () => {
  it('does not render manifest annotations or Secrets nested in a List', () => {
    const analysis = analyzeManifest(`apiVersion: v1
kind: List
metadata: {}
items:
  - apiVersion: v1
    kind: Secret
    metadata:
      name: credentials
      annotations:
        kubectl.kubernetes.io/last-applied-configuration: |
          {"apiVersion":"v1","kind":"Secret","data":{"password":"${SECRET}"}}
        example.com/embedded-manifest: |
          apiVersion: v1
          kind: Secret
          data:
            password: ${SECRET}
    data:
      password: ${SECRET}
`)
    const secret = analysis.graph.nodes.find((node) => node.kind === 'Secret')
    expect(secret).toBeDefined()
    useWorkspaceStore.setState({
      currentAnalysis: analysis,
      lastValidAnalysis: analysis,
      selectedNodeId: secret?.id ?? null,
      selectedEdgeId: null,
    })

    const { container } = render(<Inspector />)
    fireEvent.click(screen.getByRole('tab', { name: 'YAML' }))

    expect(container.textContent).not.toContain(SECRET)
    expect(container.textContent).toContain('••••••')
  })
})
