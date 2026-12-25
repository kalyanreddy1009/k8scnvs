// SPDX-License-Identifier: AGPL-3.0-only
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { analyzeManifest, simulateScenario } from '../core'
import { SimulationGraph } from './SimulationGraph'

vi.mock('./ComparisonCanvas', () => ({ ComparisonCanvas: ({ label }: { label: string }) => <div aria-label={label} /> }))
afterEach(() => cleanup())

const analysis = analyzeManifest(`apiVersion: apps/v1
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
`)
const show = (replicas: number) => {
  const result = simulateScenario(analysis, { scenario: 'scaling', resourceId: analysis.resources[0]!.id, replicas })
  render(<SimulationGraph before={analysis.graph} result={result} theme="dark" />)
}

describe('SimulationGraph', () => {
  it('lists only the statuses that occur and offers the list alternative', () => {
    show(2)

    const legend = screen.getByRole('list', { name: 'Resources by status' }).textContent
    expect(legend).toContain('added')
    expect(legend).not.toContain('removed')
    expect(screen.getByText('Resources and relationships as a list')).toBeTruthy()
    expect(screen.queryByText('This scenario changes no resources or relationships.')).toBeNull()
  })

  it('says so when nothing differs and still draws the graph', () => {
    show(1)

    expect(screen.getByText('This scenario changes no resources or relationships.')).toBeTruthy()
    expect(screen.getByLabelText('Before and after diagram')).toBeTruthy()
  })
})
