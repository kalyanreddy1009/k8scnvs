// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { analyzeManifestSet, parseManifest } from './index'

const deployment = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: storefront
  namespace: boutique
spec:
  replicas: 2
  selector:
    matchLabels:
      app: storefront
  template:
    metadata:
      labels:
        app: storefront
    spec:
      containers:
        - name: app
          image: nginx:1.27
          ports:
            - name: http
              containerPort: 80
`

const service = `apiVersion: v1
kind: Service
metadata:
  name: storefront
  namespace: boutique
spec:
  selector:
    app: storefront
  ports:
    - port: 80
      targetPort: http
`

describe('M2 multi-file resource analysis', () => {
  it('resolves selectors across files without making path part of identity', () => {
    const result = analyzeManifestSet([
      { fileName: 'workloads/deployment.yaml', source: deployment },
      { fileName: 'network/service.yaml', source: service },
    ])

    expect(result.valid).toBe(true)
    expect(result.graph.edges.filter((edge) => edge.type === 'selector')).toHaveLength(2)
    expect(result.resources.find((resource) => resource.kind === 'Deployment')?.id)
      .toBe('apps/Deployment/boutique/storefront')
    expect(result.resources.find((resource) => resource.kind === 'Service')?.id)
      .toBe('/Service/boutique/storefront')
  })

  it('diagnoses a duplicate across files at both locations, ignoring API version', () => {
    const first = `apiVersion: example.com/v1
kind: Widget
metadata:
  name: shared
  namespace: default
`
    const second = `apiVersion: example.com/v2
kind: Widget
metadata:
  name: shared
  namespace: default
`
    const result = analyzeManifestSet([
      { fileName: 'first.yaml', source: first },
      { fileName: 'nested/second.yaml', source: second },
    ])

    expect(result.valid).toBe(false)
    expect(result.graph.nodes).toHaveLength(1)
    const duplicate = result.diagnostics.find((diagnostic) => diagnostic.id.startsWith('duplicate-resource-set-'))
    expect(duplicate).toMatchObject({ severity: 'error', file: 'nested/second.yaml', line: 1 })
    expect(duplicate?.message).toContain('first.yaml at line 1')
    expect(duplicate?.message).toContain('nested/second.yaml at line 1')
    expect(result.documents).toEqual([
      expect.objectContaining({ file: 'first.yaml', valid: true, stale: false }),
      expect.objectContaining({ file: 'nested/second.yaml', valid: false }),
    ])
  })

  it('does not conflate the same kind and name in different API groups', () => {
    const result = analyzeManifestSet([
      { fileName: 'one.yaml', source: 'apiVersion: one.example/v1\nkind: Widget\nmetadata:\n  name: shared\n' },
      { fileName: 'two.yaml', source: 'apiVersion: two.example/v1\nkind: Widget\nmetadata:\n  name: shared\n' },
    ])

    expect(result.valid).toBe(true)
    expect(result.graph.nodes).toHaveLength(2)
  })

  it('keeps good files current while retaining only the invalid file as stale', () => {
    const files = [
      { fileName: 'deployment.yaml', source: deployment },
      { fileName: 'service.yaml', source: service },
    ]
    const previous = analyzeManifestSet(files)
    const broken = analyzeManifestSet([
      files[0]!,
      { fileName: 'service.yaml', source: service.replace('targetPort: http', 'targetPort: [') },
    ], previous)

    expect(broken.valid).toBe(false)
    expect(broken.documents).toEqual([
      expect.objectContaining({ file: 'deployment.yaml', valid: true, stale: false }),
      expect.objectContaining({ file: 'service.yaml', valid: false, stale: true }),
    ])
    expect(broken.graph.nodes.find((node) => node.kind === 'Deployment')?.stale).toBeUndefined()
    expect(broken.graph.nodes.find((node) => node.kind === 'Service')?.stale).toBe(true)
    expect(broken.graph.edges.filter((edge) => edge.type === 'selector')).toHaveLength(2)

    const repaired = analyzeManifestSet(files, broken)
    expect(repaired.valid).toBe(true)
    expect(repaired.graph.nodes.every((node) => !node.stale)).toBe(true)
  })

  it('allows the same resource identity in independent variants', () => {
    const files = [{ fileName: 'resource.yaml', source: service }]
    const base = analyzeManifestSet(files)
    const experiment = analyzeManifestSet(files)

    expect(base.valid).toBe(true)
    expect(experiment.valid).toBe(true)
    expect(base.resources[0]?.id).toBe(experiment.resources[0]?.id)
    expect(base.diagnostics.some((diagnostic) => diagnostic.id.startsWith('duplicate'))).toBe(false)
    expect(experiment.diagnostics.some((diagnostic) => diagnostic.id.startsWith('duplicate'))).toBe(false)
  })

  it('keeps single-file parsing on group, kind, namespace, and name identity', () => {
    const result = parseManifest(deployment, 'any-path.yaml')
    expect(result.resources[0]?.id).toBe('apps/Deployment/boutique/storefront')
    expect(result.resources[0]?.id).not.toContain('apps/v1')
    expect(result.resources[0]?.id).not.toContain('any-path')
  })
})
