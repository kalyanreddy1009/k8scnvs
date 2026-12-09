// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { boundaryGroups, filterGraphByView, GRAPH_VIEW_MODES } from './graphViews'
import type { ResourceGraph, ResourceNode, ResourceRelationship } from '../core'

function node(id: string, kind: string, name = id, extra: Partial<ResourceNode> = {}): ResourceNode {
  return {
    id, kind, name, namespace: 'default', scope: 'namespaced', category: 'workload', provenance: 'declared',
    labels: {}, containers: [], synthetic: false, ...extra,
  }
}

const service = node('/Service/default/api', 'Service', 'api', { category: 'network' })
const pod = node('/Pod/default/app', 'Pod', 'app')
const pvc = node('/PersistentVolumeClaim/default/data', 'PersistentVolumeClaim', 'data', { category: 'storage' })
const account = node('/ServiceAccount/default/builder', 'ServiceAccount', 'builder', { category: 'security' })
const worker = node('/Node/<cluster>/worker', 'Node', 'worker', { scope: 'cluster', category: 'infrastructure' })
const config = node('/ConfigMap/default/settings', 'ConfigMap', 'settings', { category: 'configuration' })
const relationships: ResourceRelationship[] = [
  { id: 'service-pod', source: service.id, target: pod.id, type: 'selector', label: 'selects', explanation: 'selector' },
  { id: 'pod-pvc', source: pod.id, target: pvc.id, type: 'explicit', label: 'uses', explanation: 'volume' },
  { id: 'pod-account', source: pod.id, target: account.id, type: 'explicit', label: 'identity', explanation: 'identity' },
  { id: 'pod-node', source: pod.id, target: worker.id, type: 'explicit', label: 'node', explanation: 'node' },
  { id: 'pod-config', source: pod.id, target: config.id, type: 'explicit', label: 'config', explanation: 'config' },
]
const graph: ResourceGraph = {
  nodes: [service, pod, pvc, account, worker, config], edges: relationships, diagnostics: [],
}

describe('M3 seven graph views', () => {
  it('lists every requested view', () => {
    expect(GRAPH_VIEW_MODES.map((mode) => mode.id)).toEqual([
      'application', 'network', 'workload', 'cluster', 'storage', 'security', 'namespace',
    ])
    expect(GRAPH_VIEW_MODES.map((mode) => mode.label)).toEqual([
      'Application architecture', 'Network flow', 'Workload hierarchy', 'Cluster infrastructure',
      'Storage architecture', 'Security relationships', 'Namespace view',
    ])
  })

  it('filters Network flow to network resources and their connected workloads', () => {
    const result = filterGraphByView(graph, 'network')
    expect(result.nodes.map((node) => node.id)).toEqual(expect.arrayContaining([service.id, pod.id]))
    expect(result.edges.map((edge) => edge.id)).toEqual(['service-pod'])
  })

  it('filters Workload hierarchy to controller and Pod relationships', () => {
    const result = filterGraphByView(graph, 'workload')
    expect(result.nodes.map((node) => node.id)).toContain(pod.id)
    expect(result.edges.map((edge) => edge.id)).not.toContain('pod-account')
  })

  it('filters Cluster infrastructure to cluster-scoped resources and links', () => {
    const result = filterGraphByView(graph, 'cluster')
    expect(result.nodes.map((node) => node.id)).toEqual(expect.arrayContaining([worker.id, pod.id]))
    expect(result.edges.map((edge) => edge.id)).toEqual(['pod-node'])
  })

  it('filters Storage and Security views by actual relationships', () => {
    const storage = filterGraphByView(graph, 'storage')
    expect(storage.nodes.map((node) => node.id)).toEqual(expect.arrayContaining([pvc.id, pod.id]))
    expect(storage.edges.map((edge) => edge.id)).toEqual(['pod-pvc'])
    const security = filterGraphByView(graph, 'security')
    expect(security.nodes.map((node) => node.id)).toEqual(expect.arrayContaining([account.id, pod.id, config.id]))
    expect(security.edges.map((edge) => edge.id)).toEqual(['pod-account', 'pod-config'])
  })

  it('keeps every ID in Namespace view and applies text filters', () => {
    expect(filterGraphByView(graph, 'namespace').nodes).toHaveLength(graph.nodes.length)
    expect(filterGraphByView(graph, 'namespace', 'settings').nodes.map((node) => node.id)).toEqual([config.id])
    expect(filterGraphByView(graph, 'namespace', 'no-match').nodes).toHaveLength(0)
  })

  it('creates namespace and Node boundary groups from actual fields', () => {
    const namespaces = boundaryGroups([pod, service, worker], 'namespace')
    expect(namespaces.get('default')?.map((node) => node.id)).toEqual([pod.id, service.id])
    expect(namespaces.get('Cluster scope')?.map((node) => node.id)).toEqual([worker.id])
    const nodeWithSchedule = { ...pod, raw: { spec: { nodeName: 'worker' } } }
    const nodes = boundaryGroups([nodeWithSchedule, worker], 'cluster')
    expect(nodes.get('worker')?.map((node) => node.id)).toEqual([nodeWithSchedule.id, worker.id])
  })

  it('keeps unknown-scope custom resources out of Cluster scope', () => {
    const custom = node('example.com/ConfigMap//custom', 'ConfigMap', 'custom', { scope: 'unknown', namespace: '', category: 'unknown' })
    expect(boundaryGroups([custom], 'namespace').get('Scope unknown')?.map((node) => node.id)).toEqual([custom.id])
    expect(boundaryGroups([custom], 'namespace').has('Cluster scope')).toBe(false)
  })
})
