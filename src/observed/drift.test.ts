// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { analyzeManifest } from '../core'
import { buildDriftComparison } from './drift'
import type { ObservedResource } from '../cluster/types'

const now = '2026-12-06T12:00:00Z'
let sequence = 0

function observed(kind: string, name: string, raw: Record<string, unknown>, apiVersion = 'v1'): ObservedResource {
  sequence += 1
  const metadata = (raw.metadata ?? {}) as Record<string, unknown>
  return {
    id: `${apiVersion.includes('/') ? apiVersion.split('/')[0] : 'core'}/${kind}/${metadata.namespace ?? '<cluster>'}/${name}`,
    apiVersion, kind, name,
    namespace: typeof metadata.namespace === 'string' ? metadata.namespace : '',
    uid: String(metadata.uid ?? `uid-${sequence}`),
    resourceVersion: String(metadata.resourceVersion ?? '10'),
    generation: Number(metadata.generation ?? 1),
    observedAt: now,
    source: 'cluster', context: 'envtest', raw,
  }
}

function deploymentSpec(replicas: number): Record<string, unknown> {
  return {
    replicas,
    selector: { matchLabels: { app: 'web' } },
    template: {
      metadata: { labels: { app: 'web' } },
      spec: { containers: [{ name: 'app', image: 'nginx:1.27' }] },
    },
  }
}

function deployment(replicas?: number): string {
  return `apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
  namespace: default
spec:
${replicas === undefined ? '' : `  replicas: ${replicas}\n`}  selector:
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
`
}

describe('desired versus observed drift', () => {
  it('reports real field changes without scalar values', () => {
    const desired = analyzeManifest(deployment(3))
    const actual = observed('Deployment', 'web', {
      apiVersion: 'apps/v1', kind: 'Deployment',
      metadata: { name: 'web', namespace: 'default', uid: 'dep-1' },
      spec: deploymentSpec(2),
    }, 'apps/v1')
    const result = buildDriftComparison(desired, [actual], { now })
    const modified = result.entries.find((entry) => entry.id === 'apps/Deployment/default/web')
    expect(modified?.status).toBe('modified')
    expect(modified?.changedPaths).toContain('spec.replicas')
    expect(JSON.stringify(modified)).not.toContain('replicas: 3')
    expect(result.nodes.some((node) => node.status === 'modified')).toBe(true)
  })

  it('does not treat missing replicas, namespace, or Service type as drift', () => {
    const desired = analyzeManifest(deployment())
    const actual = observed('Deployment', 'web', {
      apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: 'web', namespace: 'default' },
      spec: deploymentSpec(1),
    }, 'apps/v1')
    expect(buildDriftComparison(desired, [actual], { now }).entries[0]?.status).toBe('matching')

    const desiredService = analyzeManifest('apiVersion: v1\nkind: Service\nmetadata:\n  name: web\n  namespace: default\nspec:\n  selector:\n    app: web\n')
    const service = observed('Service', 'web', {
      apiVersion: 'v1', kind: 'Service', metadata: { name: 'web', namespace: 'default' },
      spec: { selector: { app: 'web' }, type: 'ClusterIP' },
    })
    const serviceResult = buildDriftComparison(desiredService, [service], { now })
    expect(serviceResult.entries[0]?.status).toBe('matching')
  })

  it('distinguishes desired-only and observed-only resources', () => {
    const desired = analyzeManifest(deployment(2))
    const result = buildDriftComparison(desired, [observed('ConfigMap', 'settings', {
      apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: 'settings', namespace: 'default' }, data: { mode: 'actual' },
    })], { now })
    expect(result.entries.find((entry) => entry.id === 'apps/Deployment/default/web')?.status).toBe('desired-only')
    expect(result.entries.find((entry) => entry.id === 'core/ConfigMap/default/settings')?.status).toBe('observed-only')
    expect(result.nodes.some((node) => node.status === 'removed')).toBe(true)
    expect(result.nodes.some((node) => node.status === 'added')).toBe(true)
  })

  it('marks old observations stale without hiding their actual values', () => {
    const desired = analyzeManifest(deployment(1))
    const actual = observed('Deployment', 'web', {
      apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: 'web', namespace: 'default' }, spec: deploymentSpec(1),
    }, 'apps/v1')
    actual.observedAt = '2026-12-06T11:58:00Z'
    const result = buildDriftComparison(desired, [actual], { now })
    expect(result.entries[0]?.status).toBe('stale')
    expect(result.entries[0]?.changedPaths).toEqual([])
  })

  it('compares ConfigMap data and omits values from change details', () => {
    const desired = analyzeManifest(`apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: settings\n  namespace: default\ndata:\n  mode: desired-value\n`)
    const actual = observed('ConfigMap', 'settings', {
      apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: 'settings', namespace: 'default' },
      data: { mode: 'observed-value' },
    })
    const result = buildDriftComparison(desired, [actual], { now })
    const entry = result.entries[0]
    expect(entry?.status).toBe('modified')
    expect(entry?.changedPaths).toEqual(['data.mode'])
    expect(entry?.unknownPaths).toEqual([])
    expect(JSON.stringify(result.summary)).not.toContain('desired-value')
    expect(JSON.stringify(result.summary)).not.toContain('observed-value')
  })

  it('still sees a change in a ConfigMap entry that is hidden everywhere else', () => {
    const embedded = (value: string) => `kind: Secret\nstringData:\n  password: ${value}\n`
    const configMap = (value: string) => ({ metadata: { name: 'bundle', namespace: 'default' }, data: { 'secret.yaml': embedded(value) } })
    const desired = analyzeManifest(JSON.stringify({ apiVersion: 'v1', kind: 'ConfigMap', ...configMap('fake-one') }))
    const compare = (value: string) => buildDriftComparison(desired, [observed('ConfigMap', 'bundle', { apiVersion: 'v1', kind: 'ConfigMap', ...configMap(value) })], { now })

    expect(compare('fake-one').entries[0]).toMatchObject({ status: 'matching', changedPaths: [] })
    const changed = compare('fake-two')
    expect(changed.entries[0]).toMatchObject({ status: 'modified', changedPaths: ['data.secret.yaml'] })
    expect(JSON.stringify(changed)).not.toMatch(/fake-(one|two)/)
  })

  it('treats unexplained observed-only fields as unknown, never modified drift', () => {
    const desired = analyzeManifest(deployment(1))
    const actual = observed('Deployment', 'web', {
      apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: 'web', namespace: 'default' },
      spec: { ...deploymentSpec(1), progressDeadlineSeconds: 600 },
    }, 'apps/v1')
    const result = buildDriftComparison(desired, [actual], { now })
    expect(result.entries[0]?.status).toBe('unknown')
    expect(result.entries[0]?.changedPaths).toEqual([])
    expect(result.entries[0]?.unknownPaths).toContain('spec.progressDeadlineSeconds')
    expect(result.nodes[0]?.status).toBe('unknown')
    expect(result.summary.headline).toContain('1 unknown')
    expect(JSON.stringify(result.summary)).not.toContain('600')
  })

  it('retains changed and unknown evidence together without overstating unknown fields', () => {
    const desired = analyzeManifest(deployment(2))
    const actual = observed('Deployment', 'web', {
      apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: 'web', namespace: 'default' },
      spec: { ...deploymentSpec(3), progressDeadlineSeconds: 600 },
    }, 'apps/v1')
    const entry = buildDriftComparison(desired, [actual], { now }).entries[0]
    expect(entry?.status).toBe('modified')
    expect(entry?.changedPaths).toContain('spec.replicas')
    expect(entry?.unknownPaths).toContain('spec.progressDeadlineSeconds')
  })

  it('applies recognized defaults only to their supporting kinds', () => {
    const source = `apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: settings\n  namespace: default\ndata:\n  mode: same\n`
    const actual = observed('ConfigMap', 'settings', {
      apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: 'settings', namespace: 'default' },
      data: { mode: 'same' }, spec: { replicas: 1, type: 'ClusterIP', sessionAffinity: 'None' },
    })
    const entry = buildDriftComparison(analyzeManifest(source), [actual], { now }).entries[0]
    expect(entry?.status).toBe('unknown')
    expect(entry?.changedPaths).toEqual([])
    expect(entry?.unknownPaths).toEqual(['spec.replicas', 'spec.sessionAffinity', 'spec.type'])
  })

  it('canonicalizes core identity and the effective default namespace', () => {
    const desired = analyzeManifest(`apiVersion: v1\nkind: Service\nmetadata:\n  name: web\nspec:\n  selector:\n    app: web\n`)
    const actual = observed('Service', 'web', {
      apiVersion: 'v1', kind: 'Service', metadata: { name: 'web' },
      spec: { selector: { app: 'web' }, type: 'ClusterIP', sessionAffinity: 'None' },
    })
    const result = buildDriftComparison(desired, [actual], { now })
    expect(result.entries).toHaveLength(1)
    expect(result.entries[0]?.id).toBe('core/Service/default/web')
    expect(result.entries[0]?.status).toBe('matching')
    expect(result.nodes[0]?.status).toBe('unchanged')
  })

  it('keeps real changed paths on stale observations and marks their nodes stale', () => {
    const desired = analyzeManifest(deployment(2))
    const actual = observed('Deployment', 'web', {
      apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: 'web', namespace: 'default' }, spec: deploymentSpec(3),
    }, 'apps/v1')
    actual.observedAt = '2026-12-06T11:58:00Z'
    const result = buildDriftComparison(desired, [actual], { now })
    expect(result.entries[0]?.status).toBe('stale')
    expect(result.entries[0]?.changedPaths).toContain('spec.replicas')
    expect(result.nodes[0]?.status).toBe('stale')
    expect(result.summary.details.some((detail) => detail.includes('spec.replicas'))).toBe(true)
  })

  it('retains evidence when an empty field exists on only one side', () => {
    const desiredEmpty = analyzeManifest(`apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: settings\n  namespace: default\ndata: {}\n`)
    const withoutData = observed('ConfigMap', 'settings', {
      apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: 'settings', namespace: 'default' },
    })
    const changed = buildDriftComparison(desiredEmpty, [withoutData], { now }).entries[0]
    expect(changed?.status).toBe('modified')
    expect(changed?.changedPaths).toEqual(['data'])

    const desiredAbsent = analyzeManifest(`apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: settings\n  namespace: default\n`)
    const withEmptyData = observed('ConfigMap', 'settings', {
      apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: 'settings', namespace: 'default' }, data: {},
    })
    const unknown = buildDriftComparison(desiredAbsent, [withEmptyData], { now }).entries[0]
    expect(unknown?.status).toBe('unknown')
    expect(unknown?.changedPaths).toEqual([])
    expect(unknown?.unknownPaths).toEqual(['data'])
  })

  it('marks old observed-only resources stale without inventing path evidence', () => {
    const actual = observed('ConfigMap', 'settings', {
      apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: 'settings', namespace: 'default' }, data: { mode: 'actual' },
    })
    actual.observedAt = '2026-12-06T11:58:00Z'
    const result = buildDriftComparison(analyzeManifest(''), [actual], { now })
    expect(result.entries[0]?.status).toBe('stale')
    expect(result.entries[0]?.changedPaths).toEqual([])
    expect(result.entries[0]?.unknownPaths).toEqual([])
    expect(result.nodes[0]?.status).toBe('stale')
    expect(result.summary.headline).toContain('1 stale')
  })

  it('aligns containers by name so a prepended sidecar is unknown, not modified drift', () => {
    const actualSpec = deploymentSpec(1)
    actualSpec.template = {
      metadata: { labels: { app: 'web' } },
      spec: { containers: [{ name: 'proxy', image: 'sidecar:1' }, { name: 'app', image: 'nginx:1.27' }] },
    }
    const actual = observed('Deployment', 'web', {
      apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: 'web', namespace: 'default' }, spec: actualSpec,
    }, 'apps/v1')
    const entry = buildDriftComparison(analyzeManifest(deployment(1)), [actual], { now }).entries[0]
    expect(entry?.status).toBe('unknown')
    expect(entry?.changedPaths).toEqual([])
    expect(entry?.unknownPaths).toEqual([
      'spec.template.spec.containers[0].image',
      'spec.template.spec.containers[0].name',
    ])
  })

  it('reports reversed initContainer order without exposing names as values', () => {
    const desired = analyzeManifest(`apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: web\n  namespace: default\nspec:\n  replicas: 1\n  selector:\n    matchLabels:\n      app: web\n  template:\n    metadata:\n      labels:\n        app: web\n    spec:\n      initContainers:\n        - name: first\n          image: busybox:1\n        - name: second\n          image: busybox:2\n      containers:\n        - name: app\n          image: nginx:1.27\n`)
    const actualSpec = deploymentSpec(1)
    actualSpec.template = {
      metadata: { labels: { app: 'web' } },
      spec: {
        initContainers: [{ name: 'second', image: 'busybox:2' }, { name: 'first', image: 'busybox:1' }],
        containers: [{ name: 'app', image: 'nginx:1.27' }],
      },
    }
    const actual = observed('Deployment', 'web', {
      apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: 'web', namespace: 'default' }, spec: actualSpec,
    }, 'apps/v1')
    const result = buildDriftComparison(desired, [actual], { now })
    const entry = result.entries[0]
    expect(entry?.status).toBe('modified')
    expect(entry?.changedPaths).toEqual([
      'spec.template.spec.initContainers[0].name',
      'spec.template.spec.initContainers[1].name',
    ])
    expect(entry?.unknownPaths).toEqual([])
    expect(JSON.stringify(result.summary)).not.toContain('first')
    expect(JSON.stringify(result.summary)).not.toContain('second')
  })

  it('does not turn a prepended observed initContainer into order drift', () => {
    const desired = analyzeManifest(`apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: web\n  namespace: default\nspec:\n  replicas: 1\n  selector:\n    matchLabels:\n      app: web\n  template:\n    metadata:\n      labels:\n        app: web\n    spec:\n      initContainers:\n        - name: first\n          image: busybox:1\n        - name: second\n          image: busybox:2\n      containers:\n        - name: app\n          image: nginx:1.27\n`)
    const actualSpec = deploymentSpec(1)
    actualSpec.template = {
      metadata: { labels: { app: 'web' } },
      spec: {
        initContainers: [
          { name: 'injected', image: 'sidecar:1' },
          { name: 'first', image: 'busybox:1' },
          { name: 'second', image: 'busybox:2' },
        ],
        containers: [{ name: 'app', image: 'nginx:1.27' }],
      },
    }
    const actual = observed('Deployment', 'web', {
      apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: 'web', namespace: 'default' }, spec: actualSpec,
    }, 'apps/v1')
    const entry = buildDriftComparison(desired, [actual], { now }).entries[0]
    expect(entry?.status).toBe('unknown')
    expect(entry?.changedPaths).toEqual([])
    expect(entry?.unknownPaths).toEqual([
      'spec.template.spec.initContainers[0].image',
      'spec.template.spec.initContainers[0].name',
    ])
  })

  it('reports an unmatched desired named container as modified evidence', () => {
    const desired = analyzeManifest(`apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: web\n  namespace: default\nspec:\n  replicas: 1\n  selector:\n    matchLabels:\n      app: web\n  template:\n    metadata:\n      labels:\n        app: web\n    spec:\n      containers:\n        - name: app\n          image: nginx:1.27\n        - name: proxy\n          image: sidecar:1\n`)
    const actual = observed('Deployment', 'web', {
      apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: 'web', namespace: 'default' }, spec: deploymentSpec(1),
    }, 'apps/v1')
    const entry = buildDriftComparison(desired, [actual], { now }).entries[0]
    expect(entry?.status).toBe('modified')
    expect(entry?.changedPaths).toEqual([
      'spec.template.spec.containers[1].image',
      'spec.template.spec.containers[1].name',
    ])
    expect(entry?.unknownPaths).toEqual([])
  })

  it('does not apply built-in defaults to same-kind custom API groups', () => {
    const customService = analyzeManifest(`apiVersion: example.com/v1\nkind: Service\nmetadata:\n  name: web\n  namespace: default\nspec:\n  selector:\n    app: web\n`)
    const service = observed('Service', 'web', {
      apiVersion: 'example.com/v1', kind: 'Service', metadata: { name: 'web', namespace: 'default' },
      spec: { selector: { app: 'web' }, type: 'ClusterIP', sessionAffinity: 'None' },
    }, 'example.com/v1')
    const serviceEntry = buildDriftComparison(customService, [service], { now }).entries[0]
    expect(serviceEntry?.status).toBe('unknown')
    expect(serviceEntry?.changedPaths).toEqual([])
    expect(serviceEntry?.unknownPaths).toEqual(['spec.sessionAffinity', 'spec.type'])

    const customDeployment = analyzeManifest(`apiVersion: example.com/v1\nkind: Deployment\nmetadata:\n  name: web\n  namespace: default\nspec: {}\n`)
    const deployment = observed('Deployment', 'web', {
      apiVersion: 'example.com/v1', kind: 'Deployment', metadata: { name: 'web', namespace: 'default' }, spec: { replicas: 1 },
    }, 'example.com/v1')
    const deploymentEntry = buildDriftComparison(customDeployment, [deployment], { now }).entries[0]
    expect(deploymentEntry?.status).toBe('unknown')
    expect(deploymentEntry?.changedPaths).toEqual([])
    expect(deploymentEntry?.unknownPaths).toEqual(['spec.replicas'])
  })

  it('never emits Secret values in drift output', () => {
    const secret = 'drift-secret-canary'
    const desired = analyzeManifest(`apiVersion: v1\nkind: Secret\nmetadata:\n  name: credentials\n  namespace: default\nstringData:\n  password: ${secret}\n`)
    const result = buildDriftComparison(desired, [], { now })
    expect(JSON.stringify(result)).not.toContain(secret)
    expect(result.entries[0]?.desired?.raw?.stringData).toEqual({ password: '••••••' })
  })
})
