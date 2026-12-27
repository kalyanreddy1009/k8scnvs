// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { analyzeManifest } from './analysis'
import { simulateScenario } from './simulation'
import { simulationFocus } from './simulationFocus'
import type { SimulationResult } from './simulationTypes'

const manifest = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  replicas: 2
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
  ports:
    - port: 80
      targetPort: 8080
---
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: data
spec:
  accessModes: [ReadWriteOnce]
  resources:
    requests:
      storage: 1Gi
`

const analysis = analyzeManifest(manifest)
const byKind = (kind: string) => analysis.resources.find((resource) => resource.kind === kind)!.id
const deployment = byKind('Deployment')
const service = byKind('Service')
const claim = byKind('PersistentVolumeClaim')

function scale(replicas: number): SimulationResult {
  return simulateScenario(analysis, { scenario: 'scaling', resourceId: deployment, replicas })
}

describe('simulationFocus', () => {
  it('points scaling at the Deployment and the Pods it expects', () => {
    const result = scale(4)

    const focus = simulationFocus('expected-pods', result, analysis.graph)

    expect(focus[0]).toBe(deployment)
    expect(focus).not.toContain(claim)
    expect(focus).not.toContain(service)
  })

  it('lights only the start card for a desired replica count', () => {
    expect(simulationFocus('desired-replicas', scale(4), analysis.graph)).toEqual([deployment])
  })

  it('shows the Service selection that sends traffic to the scaled Pods', () => {
    const result = scale(4)
    const focus = simulationFocus('service-selection', result, analysis.graph)

    // The Service and the Pods it selects are both ends of the selector edge; the Deployment is not a selector target.
    expect(focus).toContain(service)
    expect(focus).not.toContain(deployment)
    expect(focus).not.toContain(claim)
  })

  it('points a storage claim at its own card', () => {
    const result = simulateScenario(analysis, { scenario: 'storage', resourceId: claim })

    expect(simulationFocus('claim', result, analysis.graph)).toEqual([claim])
    expect(simulationFocus('class', result, analysis.graph)).toContain(claim)
  })

  it('falls back to the start card when a step has no candidate Node', () => {
    const result = scale(3)

    expect(simulationFocus('candidates', result, analysis.graph)).toEqual([deployment])
  })

  it('returns nothing when the result has no start card', () => {
    const result = { ...scale(3), sourceResourceId: undefined }

    expect(simulationFocus('desired-replicas', result, analysis.graph)).toEqual([])
    expect(simulationFocus('expected-pods', result, analysis.graph)).toEqual([])
  })

  it('returns nothing for steps that point at no card', () => {
    const result = scale(3)

    expect(simulationFocus('runtime-unknown', result, analysis.graph)).toEqual([])
    expect(simulationFocus('outcome', result, analysis.graph)).toEqual([])
  })

  it('never repeats a card', () => {
    const result = scale(4)
    const focus = simulationFocus('traffic', result, analysis.graph)

    expect(new Set(focus).size).toBe(focus.length)
  })
})
