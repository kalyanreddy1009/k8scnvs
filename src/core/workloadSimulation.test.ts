// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { analyzeManifest } from './index'
import { simulatePodFailure, simulateScaling, toSimulationGraph } from './workloadSimulation'

const secret = 'workload-simulation-secret'

function analysis(replicas = 2) {
  return analyzeManifest(`apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  replicas: ${replicas}
  selector:
    matchLabels:
      app: web
  template:
    metadata:
      labels:
        app: web
    spec:
      containers:
        - name: app
          image: nginx:1.27
          ports:
            - containerPort: 8080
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
kind: Secret
metadata:
  name: credentials
stringData:
  token: ${secret}
`)
}

describe('pure workload simulations', () => {
  it('uses the real engine for 2→5 scaling and immutable simulated output', () => {
    const input = analysis()
    const before = JSON.stringify(input)
    const result = simulateScaling(input, 'apps/Deployment/default/web', 5)
    const pods = result.graph.nodes.filter((node) => node.kind === 'Pod')

    expect(result.label).toBe('Simulated')
    expect(result.scenario).toBe('scaling')
    expect(pods).toHaveLength(5)
    expect(result.graph.nodes.find((node) => node.kind === 'ReplicaSet')?.replicas).toBe(5)
    expect(result.graph.edges.filter((edge) => edge.type === 'selector')).toHaveLength(5)
    expect(result.summary).toContain('3 expected Pods')
    expect(result.summary).toContain('3 container instances')
    expect(result.steps.map((step) => step.title)).toEqual(expect.arrayContaining(['Desired replicas', 'Expected Pods', 'Service selection']))
    expect(JSON.stringify(result)).not.toContain(secret)
    expect(JSON.stringify(input)).toBe(before)
    expect(result.graph.nodes.every((node) => node.provenance === 'simulated')).toBe(true)
    expect(result.graph.edges.every((edge) => edge.type !== 'observed')).toBe(true)
  })

  it('scales to zero without selector relationships', () => {
    const result = simulateScaling(analysis(), 'apps/Deployment/default/web', 0)
    expect(result.graph.nodes.filter((node) => node.kind === 'Pod')).toHaveLength(0)
    expect(result.graph.edges.filter((edge) => edge.type === 'selector')).toHaveLength(0)
    expect(result.steps.some((step) => step.status === 'expected')).toBe(true)
  })

  it('explains Pod failure and expected replacement without claiming live readiness', () => {
    const input = analysis()
    const pod = input.graph.nodes.find((node) => node.kind === 'Pod')!
    const result = simulatePodFailure(input, pod.id)
    const pods = result.graph.nodes.filter((node) => node.kind === 'Pod')

    expect(pods).toHaveLength(2)
    expect(pods.some((node) => node.name.includes('replacement'))).toBe(true)
    expect(result.graph.nodes.some((node) => node.id === pod.id)).toBe(false)
    expect(result.steps.map((step) => step.title)).toEqual(expect.arrayContaining(['Readiness assumption', 'Service endpoints', 'Expected replacement']))
    expect(result.steps.some((step) => step.status === 'unknown')).toBe(true)
    expect(result.label).toBe('Simulated')
  })

  it('counts PodGroup members during 11→12 scaling', () => {
    const result = simulateScaling(analysis(11), 'apps/Deployment/default/web', 12)
    expect(result.summary).toContain('adds 1 expected Pod')
    expect(result.summary).toContain('adds 1 container instance')
    expect(result.steps.find((step) => step.id === 'expected-pods')?.evidence).toContain('Expected Pods: 11 → 12')
    expect(result.steps.find((step) => step.id === 'service-selection')?.evidence).toContain('Service selector edges: 1 → 1')
  })

  it('counts selector edges correctly when leaving a PodGroup', () => {
    const result = simulateScaling(analysis(11), 'apps/Deployment/default/web', 10)
    expect(result.steps.find((step) => step.id === 'service-selection')?.evidence).toContain('Service selector edges: 1 → 10')
    expect(result.steps.find((step) => step.id === 'service-selection')?.explanation).toContain('adds 9 selector relationships')
  })

  it('replaces a grouped Pod member without losing the group selector edge', () => {
    const input = analysis(11)
    const group = input.graph.nodes.find((node) => node.kind === 'PodGroup')!
    const failed = group.members![0]!
    const result = simulatePodFailure(input, failed.id)
    const resultGroup = result.graph.nodes.find((node) => node.id === group.id)!

    expect(resultGroup.members).toHaveLength(11)
    expect(resultGroup.members?.some((member) => member.id.endsWith('/simulated-replacement'))).toBe(true)
    expect(result.graph.edges.filter((edge) => edge.type === 'selector' && edge.target === group.id)).toHaveLength(1)
  })

  it('does not invent a controller replacement for a standalone Pod', () => {
    const standalone = analyzeManifest(`apiVersion: v1
kind: Pod
metadata:
  name: standalone
spec:
  containers:
    - name: app
      image: nginx:1.27
`)
    const pod = standalone.graph.nodes[0]!
    const result = simulatePodFailure(standalone, pod.id)
    expect(result.graph.nodes.some((node) => node.name.includes('replacement'))).toBe(false)
    expect(result.steps.find((step) => step.id === 'replacement')?.status).toBe('unknown')
    expect(result.steps.find((step) => step.id === 'replacement')?.explanation).toContain('No controller')
  })

  it('rejects observed Pod targets and strips status from replacements', () => {
    const input = analysis()
    const pod = input.graph.nodes.find((node) => node.kind === 'Pod')!
    pod.provenance = 'observed'
    expect(() => simulatePodFailure(input, pod.id)).toThrow('observed')
    pod.provenance = 'expected'
    pod.raw = { status: { phase: 'Running' }, spec: { containers: [] } }
    const result = simulatePodFailure(input, pod.id)
    expect(JSON.stringify(result.graph.nodes.find((node) => node.id.endsWith('/simulated-replacement')))).not.toContain('Running')
  })

  it('rejects invalid scaling input', () => {
    expect(() => simulateScaling(analysis(), 'apps/Deployment/default/web', -1)).toThrow('nonnegative integer')
    expect(() => simulateScaling(analysis(), 'apps/Deployment/default/missing', 2)).toThrow('not found in this project')
  })

  it('removes observed input state from the simulation graph', () => {
    const input = analysis()
    const pod = input.graph.nodes.find((node) => node.kind === 'Pod')!
    pod.provenance = 'observed'
    input.graph.edges.push({ id: 'observed-event', source: pod.id, target: pod.id, type: 'observed', label: 'event', explanation: 'event' })
    const graph = toSimulationGraph(input.graph)
    expect(graph.nodes.some((node) => node.id === pod.id)).toBe(false)
    expect(graph.edges.some((edge) => edge.type === 'observed')).toBe(false)
    expect(graph.nodes.every((node) => node.provenance === 'simulated')).toBe(true)
  })
})
