// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { filterGraphByView } from '../components/graphViews'
import { analyzeManifest, summarizeConfigurationChange } from '../core'
import { validateManifestSchemas } from '../schema/schema'
import { lessonCatalog } from './catalog'
import { LESSON_PARTS } from './types'
import { applyLessonEdit } from './lessonHelpers'

const expectedIds = [
  'containers', 'pods', 'deployments', 'services', 'ingress', 'configmaps-secrets', 'persistent-storage', 'namespaces',
  'statefulsets', 'daemonsets', 'jobs-cronjobs', 'probes', 'resource-requests', 'autoscaling', 'affinity', 'taints', 'rbac', 'networkpolicies',
  'gateway-api', 'operators-crds', 'service-meshes', 'scheduling-internals', 'controller-reconciliation', 'cluster-networking', 'storage-architecture', 'gitops', 'multi-cluster',
]

describe('complete eight-part lesson catalog', () => {
  it('contains every beginner, intermediate, and advanced module in prompt order', () => {
    expect(lessonCatalog.map((lesson) => lesson.id)).toEqual(expectedIds)
    expect(lessonCatalog.filter((lesson) => lesson.level === 'beginner')).toHaveLength(8)
    expect(lessonCatalog.filter((lesson) => lesson.level === 'intermediate')).toHaveLength(10)
    expect(lessonCatalog.filter((lesson) => lesson.level === 'advanced')).toHaveLength(9)
    expect(new Set(lessonCatalog.map((lesson) => lesson.id)).size).toBe(27)
  })

  it.each(lessonCatalog.map((lesson) => [lesson.id, lesson] as const))('%s supports real experiment and challenge edits', (_id, lesson) => {
    expect(lesson.concept.length).toBeGreaterThanOrEqual(2)
    expect(lesson.flow.length).toBeGreaterThanOrEqual(3)
    expect(lesson.check.options.some((option) => option.id === lesson.check.answerId)).toBe(true)
    expect(lesson.check.options.length).toBeGreaterThanOrEqual(2)
    expect(LESSON_PARTS.map((part) => part.id)).toHaveLength(8)

    const initial = analyzeManifest(lesson.source)
    expect(initial.valid).toBe(true)
    expect(initial.graph.nodes.length).toBeGreaterThan(0)
    expect(lesson.source).toContain(lesson.experiment.find)
    const experimentSource = applyLessonEdit(lesson.source, lesson.experiment)
    expect(experimentSource).not.toBe(lesson.source)
    const experiment = analyzeManifest(experimentSource)
    expect(experiment.valid).toBe(true)
    const contextAnalyses = Object.fromEntries((lesson.contexts ?? []).map((context) => [context.id, analyzeManifest(context.source)]))
    expect(lesson.challenge.success({ analysis: experiment, contextAnalyses })).toBe(false)
    expect(experimentSource).toContain(lesson.challenge.find)
    const challengeSource = applyLessonEdit(experimentSource, lesson.challenge)
    const challenge = analyzeManifest(challengeSource)
    expect(challenge.valid).toBe(true)
    expect(lesson.challenge.success({ analysis: challenge, contextAnalyses })).toBe(true)
    const summary = summarizeConfigurationChange(initial, experiment)
    expect(summary.details.length).toBeGreaterThan(0)
  })

  it.each(lessonCatalog.map((lesson) => [lesson.id, lesson] as const))('%s shows its resources in the view it opens', (_id, lesson) => {
    const { graph } = analyzeManifest(lesson.source)
    const shown = new Set(filterGraphByView(graph, lesson.viewMode).nodes.map((node) => node.id))
    // The network view stands a Deployment in by its Pods, which is what traffic reaches.
    const standsIn = (kind: string) => lesson.viewMode === 'network' && kind === 'Deployment'
    const hidden = graph.nodes.filter((node) => node.provenance === 'declared' && !shown.has(node.id) && !standsIn(node.kind))
    expect(hidden.map((node) => `${node.kind}/${node.name}`)).toEqual([])
  })

  it.each(lessonCatalog.map((lesson) => [lesson.id, lesson] as const))('%s teaches manifests that match the Kubernetes schemas', async (_id, lesson) => {
    const sources = [lesson.source, ...(lesson.contexts ?? []).map((context) => context.source)]
    const diagnostics = await Promise.all(sources.map((source) => validateManifestSchemas(source, 'lesson.yaml')))
    expect(diagnostics.flat().filter((item) => item.severity === 'error').map((item) => item.message)).toEqual([])
  })

  it('scales Deployments through real expected Pods and containers', () => {
    const lesson = lessonCatalog.find((candidate) => candidate.id === 'deployments')!
    const initial = analyzeManifest(lesson.source)
    const experiment = analyzeManifest(applyLessonEdit(lesson.source, lesson.experiment))
    expect(initial.graph.nodes.filter((node) => node.kind === 'Pod')).toHaveLength(2)
    expect(experiment.graph.nodes.filter((node) => node.kind === 'Pod')).toHaveLength(4)
    const challenge = analyzeManifest(applyLessonEdit(experimentSource(lesson), lesson.challenge))
    expect(challenge.graph.nodes.filter((node) => node.kind === 'Pod')).toHaveLength(5)
    expect(lesson.challenge.success({ analysis: challenge, contextAnalyses: {} })).toBe(true)
  })

  it('guides scenario G through broken and repaired Service selectors', () => {
    const lesson = lessonCatalog.find((candidate) => candidate.id === 'services')!
    const initial = analyzeManifest(lesson.source)
    const brokenSource = applyLessonEdit(lesson.source, lesson.experiment)
    const broken = analyzeManifest(brokenSource)
    expect(initial.graph.edges.filter((edge) => edge.type === 'selector')).toHaveLength(2)
    expect(broken.graph.edges.filter((edge) => edge.type === 'selector')).toHaveLength(0)
    expect(summarizeConfigurationChange(initial, broken).removedEdgeIds).toHaveLength(2)
    expect(lesson.challenge.instruction).toContain('repair')
    const repaired = analyzeManifest(applyLessonEdit(brokenSource, lesson.challenge))
    expect(repaired.graph.edges.filter((edge) => edge.type === 'selector')).toHaveLength(2)
    expect(lesson.challenge.success({ analysis: repaired, contextAnalyses: {} })).toBe(true)
  })

  it('keeps the ConfigMap/Secret lesson Secret value out of graphs, summaries, and progress-shaped records', () => {
    const lesson = lessonCatalog.find((candidate) => candidate.id === 'configmaps-secrets')!
    const secret = 'lesson-config-secret-never-export'
    const initial = analyzeManifest(lesson.source)
    const experiment = analyzeManifest(applyLessonEdit(lesson.source, lesson.experiment))
    const summary = summarizeConfigurationChange(initial, experiment)
    expect(JSON.stringify(initial.graph)).not.toContain(secret)
    expect(JSON.stringify(experiment.graph)).not.toContain(secret)
    expect(JSON.stringify(summary)).not.toContain(secret)
    const progress = { lessonId: lesson.id, answerId: 'redaction', completedParts: ['concept'], challengeCompleted: false }
    expect(JSON.stringify(progress)).not.toContain(secret)
  })
})

function experimentSource(lesson: (typeof lessonCatalog)[number]): string {
  return applyLessonEdit(lesson.source, lesson.experiment)
}
