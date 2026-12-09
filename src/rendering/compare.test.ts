// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { analyzeManifestSet } from '../core/analysis'
import { analyzeRenderedDocuments, buildRenderComparison } from './compare'

const oldSecret = 'render-comparison-old-secret'
const newSecret = 'render-comparison-new-secret'

interface WorkloadOptions {
  replicas?: number
  image?: string
  containerPort?: number
  configName?: string
}

function workload({
  replicas = 2,
  image = 'nginx:1.27',
  containerPort = 8080,
  configName = 'settings',
}: WorkloadOptions = {}): string {
  return `apiVersion: apps/v1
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
          image: ${image}
          ports:
            - name: http
              containerPort: ${containerPort}
          envFrom:
            - configMapRef:
                name: ${configName}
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
      targetPort: http
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: settings
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: other-settings
`
}

function referencePod(configName: string): string {
  return `apiVersion: v1
kind: Pod
metadata:
  name: references
spec:
  containers:
    - name: app
      image: nginx
      envFrom:
        - configMapRef:
            name: ${configName}
`
}

function secretSource(value: string): string {
  return `apiVersion: v1
kind: Secret
metadata:
  name: credentials
stringData:
  token: ${value}
`
}

function configMap(name: string): string {
  return `apiVersion: v1
kind: ConfigMap
metadata:
  name: ${name}
`
}

describe('rendered document analysis', () => {
  it('maps helper documents directly to ManifestSource fileName and source', () => {
    const result = analyzeRenderedDocuments([
      { fileName: 'chart/templates/web.yaml', source: workload() },
      { fileName: 'chart/templates/secret.yaml', source: secretSource(oldSecret) },
    ])

    expect(result.resources.map((resource) => resource.source.file)).toEqual([
      'chart/templates/web.yaml',
      'chart/templates/web.yaml',
      'chart/templates/web.yaml',
      'chart/templates/web.yaml',
      'chart/templates/secret.yaml',
    ])
    expect(result.resources.find((resource) => resource.kind === 'Deployment')?.spec.replicas).toBe(2)
  })
})

describe('render comparison', () => {
  it('marks modified replicas, images, ports, and changed references using graph semantics', () => {
    const previous = analyzeRenderedDocuments([{
      fileName: 'workload.yaml',
      source: `${workload()}---\n${referencePod('settings')}`,
    }])
    const next = analyzeRenderedDocuments([{
      fileName: 'workload.yaml',
      source: `${workload({ replicas: 3, image: 'nginx:1.28', containerPort: 9090, configName: 'other-settings' })}---\n${referencePod('other-settings')}`,
    }])

    const comparison = buildRenderComparison(previous, next)
    const deploymentId = 'apps/Deployment/default/web'
    const commonPods = comparison.nodes.filter((entry) =>
      entry.resource.kind === 'Pod' && entry.resource.provenance === 'expected' && entry.status === 'modified')

    expect(comparison.summary.modifiedNodeIds).toContain(deploymentId)
    expect(commonPods.map((entry) => entry.resource.id)).toEqual([
      `${deploymentId}/expected-pod-1`,
      `${deploymentId}/expected-pod-2`,
    ])
    expect(comparison.nodes.find((entry) => entry.resource.id === `${deploymentId}/expected-pod-3`)?.status).toBe('added')
    expect(comparison.nodes.find((entry) => entry.resource.id === `${deploymentId}/expected-replicaset`)?.status).toBe('modified')
    expect(comparison.nodes.find((entry) => entry.resource.id === '/Service/default/web')?.status).toBe('unchanged')

    const changedReferences = comparison.edges.filter((entry) =>
      entry.relationship.type === 'explicit' && entry.relationship.source === '/Pod/default/references')
    expect(changedReferences).toEqual(expect.arrayContaining([
      expect.objectContaining({ status: 'removed', relationship: expect.objectContaining({ target: '/ConfigMap/default/settings' }) }),
      expect.objectContaining({ status: 'added', relationship: expect.objectContaining({ target: '/ConfigMap/default/other-settings' }) }),
    ]))
  })

  it('keeps added and removed resources and relationships in the union', () => {
    const previous = analyzeManifestSet([
      { fileName: 'old.yaml', source: configMap('old-only') },
      { fileName: 'shared.yaml', source: configMap('shared') },
    ])
    const next = analyzeManifestSet([
      { fileName: 'new.yaml', source: configMap('new-only') },
      { fileName: 'shared.yaml', source: configMap('shared') },
    ])

    const comparison = buildRenderComparison(previous, next)

    expect(comparison.nodes.find((entry) => entry.resource.name === 'old-only')).toMatchObject({ status: 'removed' })
    expect(comparison.nodes.find((entry) => entry.resource.name === 'new-only')).toMatchObject({ status: 'added' })
    expect(comparison.nodes.find((entry) => entry.resource.name === 'shared')).toMatchObject({ status: 'unchanged' })
    expect(comparison.summary.addedNodeIds).toContain('/ConfigMap/default/new-only')
    expect(comparison.summary.removedNodeIds).toContain('/ConfigMap/default/old-only')
    expect(comparison.edges).toEqual([])
  })

  it('keeps Secret values out of summaries and redacted graph DTOs without mutating either analysis', () => {
    const previous = analyzeRenderedDocuments([
      { fileName: 'workload.yaml', source: workload() },
      { fileName: 'secret.yaml', source: secretSource(oldSecret) },
    ])
    const next = analyzeRenderedDocuments([
      { fileName: 'workload.yaml', source: workload() },
      { fileName: 'secret.yaml', source: secretSource(newSecret) },
    ])
    const previousText = JSON.stringify(previous)
    const nextText = JSON.stringify(next)

    const comparison = buildRenderComparison(previous, next)
    const secret = comparison.nodes.find((entry) => entry.resource.kind === 'Secret')

    expect(secret?.status).toBe('modified')
    expect(comparison.summary.modifiedNodeIds).toContain('/Secret/default/credentials')
    expect(comparison.summary.details.join(' ')).toContain('stringData.token')
    expect(comparison.summary.details.join(' ')).toContain('values omitted')
    expect(JSON.stringify(comparison.summary)).not.toContain(oldSecret)
    expect(JSON.stringify(comparison.summary)).not.toContain(newSecret)
    expect(JSON.stringify(comparison.nodes)).not.toContain(oldSecret)
    expect(JSON.stringify(comparison.nodes)).not.toContain(newSecret)
    expect(JSON.stringify(previous)).toBe(previousText)
    expect(JSON.stringify(next)).toBe(nextText)
  })

  it('marks every common node and edge unchanged when semantics are identical', () => {
    const previous = analyzeRenderedDocuments([{ fileName: 'workload.yaml', source: workload() }])
    const next = analyzeRenderedDocuments([{ fileName: 'workload.yaml', source: workload() }])

    const comparison = buildRenderComparison(previous, next)

    expect(comparison.summary.modifiedNodeIds).toEqual([])
    expect(comparison.nodes.every((entry) => entry.status === 'unchanged')).toBe(true)
    expect(comparison.edges.every((entry) => entry.status === 'unchanged')).toBe(true)
  })
})
