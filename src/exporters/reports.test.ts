// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { analyzeManifest } from '../core'
import { toStoredProject, useWorkspaceStore } from '../store/workspace'
import { createInventoryReport, createLearningProgressReport, createRelationshipReport, projectContainsSecrets } from './reports'

const secretSource = `apiVersion: v1
kind: Secret
metadata:
  name: credentials
stringData:
  token: report-secret-sentinel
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
    - name: credentials
      secret:
        secretName: credentials
`

describe('safe export reports', () => {
  it('allowlists inventory and exact relationship DTOs without Secret values or raw configuration', () => {
    const analysis = analyzeManifest(secretSource, 'secret.yaml')
    const state = {
      ...useWorkspaceStore.getState(),
      projectName: 'Security review',
      viewMode: 'security' as const,
      currentAnalysis: analysis,
      lastValidAnalysis: analysis,
    }
    const inventory = createInventoryReport(state, '2026-12-05T00:00:00.000Z')
    const relationships = createRelationshipReport(state, '2026-12-05T00:00:00.000Z')
    const serialized = JSON.stringify({ inventory, relationships })

    expect(serialized).not.toContain('report-secret-sentinel')
    expect(serialized).not.toContain('stringData')
    expect(serialized).not.toContain('raw')
    expect(serialized).toContain('credentials')
    expect(inventory.format).toBe('k8scnvs-inventory-v1')
    expect(inventory.metadata).toMatchObject({
      projectName: 'Security review', viewMode: 'security', stale: false,
      exportedAt: '2026-12-05T00:00:00.000Z',
    })
    expect(inventory.resources.map((resource) => resource.kind)).toEqual(['Secret', 'Pod'])
    expect(relationships.format).toBe('k8scnvs-relationships-v1')
    expect(relationships.relationships).toEqual(analysis.graph.edges)
    expect(relationships.nodes.map((node) => node.id).sort()).toEqual(analysis.graph.nodes.map((node) => node.id).sort())
  })

  it('exports only progress IDs and rejects simulated relationship graphs', () => {
    const analysis = analyzeManifest(secretSource, 'secret.yaml')
    const state = {
      ...useWorkspaceStore.getState(), projectName: 'Learning safety',
      currentAnalysis: analysis, lastValidAnalysis: analysis,
    }
    const progress = {
      schemaVersion: 1 as const, projectId: state.projectId, lastLessonId: 'configmaps-secrets',
      lessons: { 'configmaps-secrets': { completedParts: ['concept' as const], answerId: 'redaction', answerCorrect: true, challengeCompleted: true, updatedAt: '2026-12-05T00:00:00.000Z' } },
    }
    const report = createLearningProgressReport(state, progress, '2026-12-05T00:00:00.000Z')
    expect(report.format).toBe('k8scnvs-learning-v1')
    expect(report.progress).toEqual(progress)
    expect(JSON.stringify(report)).not.toContain('report-secret-sentinel')
    expect(JSON.stringify(report)).not.toContain('stringData')

    const simulated = {
      ...state,
      lastValidAnalysis: {
        ...analysis,
        graph: { ...analysis.graph, nodes: analysis.graph.nodes.map((node) => ({ ...node, provenance: 'simulated' as const })) },
      },
    }
    expect(() => createRelationshipReport(simulated)).toThrow('Simulated graphs cannot be exported')
  })

  it('detects Secrets in inactive variants and stale saved source regardless of persistence consent', () => {
    const state = useWorkspaceStore.getState()
    const safeFile = {
      ...state.variants[0]!.files[0]!,
      source: 'apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: safe\n',
      savedSource: 'apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: safe\n',
      containsSecret: false,
    }
    const project = toStoredProject({
      ...state,
      secretPersistenceOptIn: true,
      variants: [
        { ...state.variants[0]!, files: [safeFile] },
        {
          ...state.variants[0]!, id: 'sensitive', name: 'Sensitive',
          files: [{ ...safeFile, id: 'secret', source: '', savedSource: secretSource, containsSecret: true }],
        },
      ],
    })

    expect(projectContainsSecrets(project)).toBe(true)
    expect(projectContainsSecrets({ ...project, variants: [project.variants[0]!] })).toBe(false)
  })
})
