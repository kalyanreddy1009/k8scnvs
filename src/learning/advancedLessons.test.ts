// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { analyzeManifest, simulateScenario, summarizeConfigurationChange } from '../core'
import type { AnalysisResult } from '../core'
import { advancedLessons } from './advancedLessons'
import type { LessonDefinition } from './types'

const expectedIds = [
  'gateway-api',
  'operators-crds',
  'service-meshes',
  'scheduling-internals',
  'controller-reconciliation',
  'cluster-networking',
  'storage-architecture',
  'gitops',
  'multi-cluster',
]

function lesson(id: string): LessonDefinition {
  const result = advancedLessons.find((candidate) => candidate.id === id)
  if (!result) throw new Error(`Missing advanced lesson ${id}`)
  return result
}

function contextsOf(definition: LessonDefinition): Record<string, AnalysisResult> {
  return Object.fromEntries((definition.contexts ?? []).map((context) => [context.id, analyzeManifest(context.source)]))
}

function occurrences(source: string, find: string): number {
  return source.split(find).length - 1
}

function experimentSource(definition: LessonDefinition): string {
  return definition.source.replace(definition.experiment.find, definition.experiment.replacement)
}

function challengeSource(definition: LessonDefinition): string {
  return experimentSource(definition).replace(definition.challenge.find, definition.challenge.replacement)
}

function resource(definition: LessonDefinition, analysis: AnalysisResult, kind: string) {
  const result = analysis.resources.find((candidate) => candidate.kind === kind)
  if (!result) throw new Error(`Missing ${kind} in ${definition.id}`)
  return result
}

function step(analysis: AnalysisResult, scenario: 'scheduling' | 'networking' | 'storage', id: string) {
  const result = simulateScenario(analysis, { scenario }).steps.find((candidate) => candidate.id === id)
  if (!result) throw new Error(`Missing ${scenario}/${id} step`)
  return result
}

describe('advanced lesson catalog contracts', () => {
  it('exports all nine advanced modules in prompt order without deferred requirements', () => {
    expect(advancedLessons.map((definition) => definition.id)).toEqual(expectedIds)
    expect(advancedLessons.every((definition) => definition.level === 'advanced')).toBe(true)
    expect(advancedLessons.every((definition) => definition.challenge.requires === undefined)).toBe(true)
  })

  it.each(advancedLessons.map((definition) => [definition.id, definition] as const))(
    '%s executes every eight-part edit and evaluation contract',
    (_id, definition) => {
      expect(definition.concept.length).toBeGreaterThanOrEqual(2)
      expect(definition.flow.length).toBeGreaterThanOrEqual(3)
      expect(definition.summary.length).toBeGreaterThan(20)
      expect(definition.check.options.length).toBeGreaterThanOrEqual(2)
      expect(new Set(definition.check.options.map((option) => option.id)).size).toBe(definition.check.options.length)
      expect(definition.check.options.filter((option) => option.id === definition.check.answerId)).toHaveLength(1)
      expect(definition.check.explanation.length).toBeGreaterThan(20)

      const initial = analyzeManifest(definition.source)
      expect(initial.valid).toBe(true)
      expect(initial.graph.nodes.length).toBeGreaterThan(0)
      expect(initial.graph.nodes.every((node) => node.provenance !== 'observed')).toBe(true)
      expect(occurrences(definition.source, definition.experiment.find)).toBe(1)
      expect(definition.experiment.replacement).not.toBe(definition.experiment.find)

      const changedSource = experimentSource(definition)
      expect(changedSource).not.toBe(definition.source)
      const experiment = analyzeManifest(changedSource)
      expect(experiment.valid).toBe(true)
      expect(summarizeConfigurationChange(initial, experiment).details.length).toBeGreaterThan(0)
      expect(occurrences(changedSource, definition.challenge.find)).toBe(1)
      expect(definition.challenge.replacement).not.toBe(definition.challenge.find)

      const contextAnalyses = contextsOf(definition)
      expect(definition.challenge.success({ analysis: experiment, contextAnalyses })).toBe(false)
      const completed = analyzeManifest(challengeSource(definition))
      expect(completed.valid).toBe(true)
      const evaluation = { analysis: completed, contextAnalyses }
      expect(definition.challenge.success(evaluation)).toBe(true)
      expect(definition.challenge.success(evaluation)).toBe(true)

      const declaredKinds = new Set([
        ...initial.resources.map((item) => item.kind),
        ...Object.values(contextAnalyses).flatMap((analysis) => analysis.resources.map((item) => item.kind)),
      ])
      for (const kind of declaredKinds) expect(definition.resourceNotes[kind]).toBeTruthy()
      for (const analysis of Object.values(contextAnalyses)) {
        expect(analysis.valid).toBe(true)
        expect(analysis.graph.nodes.length).toBeGreaterThan(0)
        expect(analysis.graph.nodes.every((node) => node.provenance !== 'observed')).toBe(true)
      }
    },
  )

  it('keeps every fixture free of Secret payloads and observed-state claims', () => {
    for (const definition of advancedLessons) {
      const sources = [definition.source, ...(definition.contexts ?? []).map((context) => context.source)]
      for (const source of sources) {
        expect(source).not.toMatch(/^kind: Secret$/m)
        expect(source).not.toMatch(/^(stringData|data):$/m)
        const analysis = analyzeManifest(source)
        expect(analysis.graph.nodes.every((node) => node.provenance !== 'observed')).toBe(true)
        expect(analysis.graph.edges.every((edge) => edge.type !== 'observed')).toBe(true)
      }
    }
  })
})

describe('advanced lesson engine fixtures', () => {
  it('resolves actual Gateway parentRefs and weighted rules backendRefs', () => {
    const definition = lesson('gateway-api')
    const completed = analyzeManifest(challengeSource(definition))
    const route = resource(definition, completed, 'HTTPRoute')
    const backends = (route.spec.rules as Array<{ backendRefs: Array<{ name: string; weight: number }> }>)[0]!.backendRefs
    expect(backends).toEqual([
      { group: '', kind: 'Service', name: 'shop-stable', port: 80, weight: 90 },
      { group: '', kind: 'Service', name: 'shop-canary', port: 80, weight: 10 },
    ])
    expect(completed.graph.edges.filter((edge) => edge.source === route.id && edge.type === 'explicit')).toHaveLength(3)
    expect(completed.graph.nodes.some((node) => node.kind === 'UnresolvedReference')).toBe(false)
  })

  it('links a CRD only to custom resources inside its API group and kind boundary', () => {
    const definition = lesson('operators-crds')
    const completed = analyzeManifest(challengeSource(definition))
    const crd = resource(definition, completed, 'CustomResourceDefinition')
    const crdEdges = completed.graph.edges.filter((edge) => edge.source === crd.id)
    expect(crdEdges).toHaveLength(1)
    expect(crdEdges[0]!.type).toBe('inferred')
    expect(completed.graph.nodes.find((node) => node.id === crdEdges[0]!.target)).toMatchObject({
      kind: 'Widget', name: 'sample-widget',
    })
    expect(completed.resources.some((item) => item.kind === 'Widget' && item.apiVersion === 'other.example/v1')).toBe(true)
    expect(crdEdges.some((edge) => edge.target.includes('other.example'))).toBe(false)
  })

  it('models a weighted service-mesh canary as intent while live traffic stays unknown', () => {
    const definition = lesson('service-meshes')
    const completed = analyzeManifest(challengeSource(definition))
    const route = resource(definition, completed, 'HTTPRoute')
    const simulation = simulateScenario(completed, { scenario: 'networking', resourceId: route.id })
    expect(simulation.label).toBe('Simulated')
    expect(simulation.steps.find((item) => item.id === 'backend')?.status).toBe('expected')
    expect(simulation.steps.find((item) => item.id === 'endpoints')?.status).toBe('expected')
    expect(simulation.steps.find((item) => item.id === 'pods')?.status).toBe('expected')
    expect(simulation.steps.find((item) => item.id === 'traffic')).toMatchObject({ status: 'unknown' })
    expect(simulation.steps.find((item) => item.id === 'traffic')?.evidence).toContain('No real request is sent.')
    expect(simulation.graph.nodes.every((node) => node.provenance === 'simulated')).toBe(true)
    expect(definition.source).not.toMatch(/\b(requests per second|latency|error rate|observed traffic)\b/i)
  })

  it('uses static scheduling rules without selecting a real Node', () => {
    const definition = lesson('scheduling-internals')
    const completed = analyzeManifest(challengeSource(definition))
    expect(step(completed, 'scheduling', 'candidates')).toMatchObject({ status: 'expected' })
    expect(step(completed, 'scheduling', 'candidates').evidence).toContain('node-linux is eligible.')
    expect(step(completed, 'scheduling', 'blockers').evidence.join(' ')).toContain('node-windows')
    expect(step(completed, 'scheduling', 'requests')).toMatchObject({ status: 'expected' })
    expect(step(completed, 'scheduling', 'outcome')).toMatchObject({ status: 'unknown' })
  })

  it('derives reconciliation and a simulated replacement from the real workload graph', () => {
    const definition = lesson('controller-reconciliation')
    const completed = analyzeManifest(challengeSource(definition))
    const failedPod = completed.graph.nodes.find((node) => node.kind === 'Pod' && node.provenance === 'expected')
    expect(failedPod).toBeDefined()
    const simulation = simulateScenario(completed, { scenario: 'pod-failure', resourceId: failedPod!.id })
    expect(simulation.steps.find((item) => item.id === 'replacement')).toMatchObject({ status: 'expected' })
    expect(simulation.steps.find((item) => item.id === 'readiness')).toMatchObject({ status: 'unknown' })
    expect(simulation.graph.nodes.some((node) => node.id.endsWith('/simulated-replacement') && node.provenance === 'simulated')).toBe(true)
  })

  it('walks the declared cluster request path but never sends traffic', () => {
    const definition = lesson('cluster-networking')
    const completed = analyzeManifest(challengeSource(definition))
    for (const id of ['entry', 'backend', 'endpoints', 'pods', 'ports']) {
      expect(step(completed, 'networking', id)).toMatchObject({ status: 'expected' })
    }
    expect(step(completed, 'networking', 'traffic')).toMatchObject({ status: 'unknown' })
  })

  it('evaluates storage binding, class, and mounts without claiming attachment', () => {
    const definition = lesson('storage-architecture')
    const completed = analyzeManifest(challengeSource(definition))
    expect(step(completed, 'storage', 'binding')).toMatchObject({ status: 'expected' })
    expect(step(completed, 'storage', 'class')).toMatchObject({ status: 'expected' })
    expect(step(completed, 'storage', 'mounts')).toMatchObject({ status: 'expected' })
    expect(step(completed, 'storage', 'topology')).toMatchObject({ status: 'unknown' })
    expect(completed.graph.edges.filter((edge) => edge.type === 'explicit' && edge.label.includes('PersistentVolume')).length).toBeGreaterThan(0)
  })

  it('compares local GitOps desired snapshots rather than observed cluster drift', () => {
    const definition = lesson('gitops')
    const contextAnalyses = contextsOf(definition)
    const desired = contextAnalyses.desired!
    const lastSynced = contextAnalyses['last-synced']!
    const experiment = analyzeManifest(experimentSource(definition))
    const completed = analyzeManifest(challengeSource(definition))
    expect(summarizeConfigurationChange(experiment, desired).details.length).toBeGreaterThan(0)
    expect(summarizeConfigurationChange(completed, desired).details).toEqual([])
    expect(summarizeConfigurationChange(lastSynced, completed).details.length).toBeGreaterThan(0)
    expect([desired, lastSynced, completed].every((analysis) => analysis.graph.nodes.every((node) => node.provenance !== 'observed'))).toBe(true)
  })

  it('keeps multi-cluster sources isolated and evaluates both context analyses', () => {
    const definition = lesson('multi-cluster')
    expect(definition.contexts?.map((context) => context.id)).toEqual(['east', 'west'])
    expect(definition.contexts?.[0]!.source).not.toBe(definition.contexts?.[1]!.source)
    const contextAnalyses = contextsOf(definition)
    const completed = analyzeManifest(challengeSource(definition))
    expect(definition.challenge.success({ analysis: completed, contextAnalyses: { east: contextAnalyses.east! } })).toBe(false)
    expect(definition.challenge.success({ analysis: completed, contextAnalyses })).toBe(true)
    for (const contextId of ['east', 'west']) {
      const analysis = contextAnalyses[contextId]!
      expect(analysis.valid).toBe(true)
      expect(analysis.graph.edges.some((edge) => edge.type === 'selector')).toBe(true)
      expect(analysis.graph.nodes.every((node) => node.provenance !== 'observed')).toBe(true)
      const nodeIds = new Set(analysis.graph.nodes.map((node) => node.id))
      expect(analysis.graph.edges.every((edge) => nodeIds.has(edge.source) && nodeIds.has(edge.target))).toBe(true)
    }
  })
})
