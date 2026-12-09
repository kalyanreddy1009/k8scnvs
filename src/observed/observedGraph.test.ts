// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { buildObservedGraph } from './observedGraph'
import type { ObservedResource } from '../cluster/types'

const context = 'envtest'
const observedAt = '2026-12-06T12:00:00Z'
let sequence = 0

function resource(kind: string, name: string, raw: Record<string, unknown>, apiVersion = 'v1'): ObservedResource {
  sequence += 1
  const metadata = (raw.metadata ?? {}) as Record<string, unknown>
  return {
    id: `${apiVersion.includes('/') ? apiVersion.split('/')[0] : 'core'}/${kind}/${metadata.namespace ?? '<cluster>'}/${name}`,
    apiVersion,
    kind,
    name,
    namespace: typeof metadata.namespace === 'string' ? metadata.namespace : '',
    uid: String(metadata.uid ?? `uid-${sequence}`),
    resourceVersion: String(metadata.resourceVersion ?? '10'),
    generation: Number(metadata.generation ?? 1),
    observedAt,
    source: 'cluster',
    context,
    raw,
  }
}

function pod(name: string, uid: string): ObservedResource {
  return resource('Pod', name, {
    apiVersion: 'v1', kind: 'Pod',
    metadata: { name, namespace: 'shop', uid, resourceVersion: '11', generation: 1, labels: { app: 'web' } },
    spec: { containers: [{ name: 'app', image: 'nginx:1.27' }] },
    status: { phase: 'Running' },
  })
}

describe('observed cluster graph', () => {
  it('preserves observed provenance, actual status and redacted raw data', () => {
    const secret = 'observed-annotation-secret'
    const item = pod('web-1', 'pod-1')
    item.raw.metadata = {
      ...item.raw.metadata as Record<string, unknown>,
      annotations: { 'kubectl.kubernetes.io/last-applied-configuration': secret },
    }
    const graph = buildObservedGraph([item])
    const node = graph.nodes[0]!
    expect(node.provenance).toBe('observed')
    expect(node.synthetic).toBe(false)
    expect(node.observed).toMatchObject({ uid: 'pod-1', resourceVersion: '11', context })
    expect(node.containers[0]?.image).toBe('nginx:1.27')
    expect(node.raw?.status).toEqual({ phase: 'Running' })
    expect(JSON.stringify(node.raw)).not.toContain(secret)
    expect(node.source).toBeUndefined()
  })

  it('creates owner edges only by actual ownerReference UID', () => {
    const deployment = resource('Deployment', 'web', { apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: 'web', namespace: 'shop', uid: 'deployment-1' } }, 'apps/v1')
    const replicaSet = resource('ReplicaSet', 'web-abc', {
      apiVersion: 'apps/v1', kind: 'ReplicaSet',
      metadata: { name: 'web-abc', namespace: 'shop', uid: 'rs-1', ownerReferences: [{ apiVersion: 'apps/v1', kind: 'Deployment', name: 'web', uid: 'deployment-1' }] },
    }, 'apps/v1')
    const podItem = pod('web-abc-1', 'pod-1')
    podItem.raw.metadata = {
      ...podItem.raw.metadata as Record<string, unknown>,
      ownerReferences: [{ apiVersion: 'apps/v1', kind: 'ReplicaSet', name: 'web-abc', uid: 'rs-1' }],
    }
    const unrelated = pod('web-abc-2', 'pod-2')
    unrelated.raw.metadata = {
      ...unrelated.raw.metadata as Record<string, unknown>,
      ownerReferences: [{ apiVersion: 'apps/v1', kind: 'ReplicaSet', name: 'web-abc', uid: 'missing-uid' }],
    }

    const graph = buildObservedGraph([deployment, replicaSet, podItem, unrelated])
    expect(graph.edges.map((edge) => `${edge.source}->${edge.target}`)).toEqual([
      'apps/Deployment/shop/web->apps/ReplicaSet/shop/web-abc',
      'apps/ReplicaSet/shop/web-abc->core/Pod/shop/web-abc-1',
    ])
    expect(graph.edges.every((edge) => edge.type === 'observed')).toBe(true)
    expect(graph.diagnostics.some((diagnostic) => diagnostic.message.includes('missing-uid'))).toBe(true)
  })

  it('links Services and EndpointSlices to actual endpoints', () => {
    const service = resource('Service', 'web', { apiVersion: 'v1', kind: 'Service', metadata: { name: 'web', namespace: 'shop', uid: 'svc-1' } })
    const podItem = pod('web-1', 'pod-1')
    const slice = resource('EndpointSlice', 'web-slice', {
      apiVersion: 'discovery.k8s.io/v1', kind: 'EndpointSlice',
      metadata: { name: 'web-slice', namespace: 'shop', uid: 'slice-1', labels: { 'kubernetes.io/service-name': 'web' } },
      addressType: 'IPv4',
      endpoints: [{ addresses: ['10.0.0.8'], targetRef: { kind: 'Pod', name: 'web-1', namespace: 'shop', uid: 'pod-1' }, conditions: { ready: true } }],
    }, 'discovery.k8s.io/v1')

    const graph = buildObservedGraph([service, podItem, slice])
    expect(graph.edges.map((edge) => `${edge.source}->${edge.target}`)).toEqual([
      'core/Service/shop/web->discovery.k8s.io/EndpointSlice/shop/web-slice',
      'discovery.k8s.io/EndpointSlice/shop/web-slice->core/Pod/shop/web-1',
    ])
    expect(graph.edges.every((edge) => edge.type === 'observed')).toBe(true)
  })

  it('rejects Secret resources and duplicate observed identities', () => {
    const secret = resource('Secret', 'credentials', { apiVersion: 'v1', kind: 'Secret', metadata: { name: 'credentials', namespace: 'shop', uid: 'secret-1' } })
    expect(() => buildObservedGraph([secret])).toThrow('Secret resources are not accepted')

    const first = pod('web-1', 'pod-1')
    const second = pod('web-1', 'pod-2')
    expect(() => buildObservedGraph([first, second])).toThrow('Duplicate observed resource identity')
  })
})
