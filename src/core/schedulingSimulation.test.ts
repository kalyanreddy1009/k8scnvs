// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { analyzeManifest } from './index'
import { simulateScheduling } from './schedulingSimulation'

const source = `apiVersion: v1
kind: Node
metadata:
  name: worker-a
  labels:
    zone: a
status:
  allocatable:
    cpu: "2"
    memory: 2Gi
---
apiVersion: v1
kind: Node
metadata:
  name: worker-b
  labels:
    zone: b
spec:
  taints:
    - key: dedicated
      value: ml
      effect: NoSchedule
---
apiVersion: v1
kind: Pod
metadata:
  name: app
spec:
  nodeSelector:
    zone: a
  containers:
    - name: app
      image: nginx:1.27
      resources:
        requests:
          cpu: 250m
          memory: 128Mi
`

describe('pure scheduling simulation', () => {
  it('lists real candidates, blockers, requests, and unknown runtime availability', () => {
    const input = analyzeManifest(source)
    const before = JSON.stringify(input)
    const result = simulateScheduling(input, '/Pod/default/app')

    expect(result.label).toBe('Simulated')
    expect(result.steps.find((step) => step.title === 'Candidate Nodes')?.evidence.join(' ')).toContain('worker-a')
    expect(result.steps.find((step) => step.title === 'Blocking conditions')?.evidence.join(' ')).toContain('worker-b')
    expect(result.steps.find((step) => step.title === 'Resource requests')?.evidence.join(' ')).toContain('250m')
    expect(result.steps.find((step) => step.title === 'Resource requests')?.evidence.join(' ')).toContain('128Mi')
    expect(result.steps.some((step) => step.title === 'Scheduler outcome' && step.status === 'unknown')).toBe(true)
    expect(result.summary).toContain('1 eligible Node')
    expect(JSON.stringify(result)).not.toContain('observed')
    expect(JSON.stringify(input)).toBe(before)
  })

  it('reports no eligible Nodes without inventing a placement', () => {
    const result = simulateScheduling(analyzeManifest(source.replace('zone: a\n  containers', 'zone: missing\n  containers')), '/Pod/default/app')
    expect(result.summary).toContain('no eligible Nodes')
    expect(result.steps.some((step) => step.status === 'blocked')).toBe(true)
    expect(result.steps.some((step) => step.title === 'Scheduler outcome' && step.status === 'unknown')).toBe(true)
  })

  it('leaves placement unknown when the project declares no Nodes', () => {
    const podOnly = source.slice(source.lastIndexOf('apiVersion'))
    const result = simulateScheduling(analyzeManifest(podOnly), '/Pod/default/app')
    expect(result.summary).toContain('no Nodes are declared')
    expect(result.steps.find((step) => step.id === 'candidates')?.status).toBe('unknown')
    expect(result.steps.every((step) => step.status !== 'blocked')).toBe(true)
  })

  it('handles a missing workload explicitly', () => {
    const result = simulateScheduling(analyzeManifest(source), '/Pod/default/missing')
    expect(result.steps[0]?.explanation).toContain('not found in this project')
    expect(result.steps[0]?.status).toBe('blocked')
  })
})
