// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { stringify } from 'yaml'
import { analyzeManifestSet } from './index'
import { podGroupThreshold } from './podGroups'

function analyze(values: Record<string, unknown>[]) {
  return analyzeManifestSet([{ fileName: 'fixture.yaml', source: values.map((value) => stringify(value)).join('---\n') }])
}

function deployment(name: string, replicas: number) {
  return {
    apiVersion: 'apps/v1',
    kind: 'Deployment',
    metadata: { name },
    spec: {
      replicas,
      selector: { matchLabels: { app: name } },
      template: { metadata: { labels: { app: name } }, spec: { containers: [{ name: 'c', image: 'nginx' }] } },
    },
  }
}

describe('podGroupThreshold', () => {
  it('groups workloads above 10 Pods up to 150 project Pods, and above 1 Pod beyond that', () => {
    expect(podGroupThreshold(150)).toBe(10)
    expect(podGroupThreshold(151)).toBe(1)
  })
})

describe('Pod groups for every workload', () => {
  it('groups 200 Deployments of 3 replicas without warnings', () => {
    const result = analyze(Array.from({ length: 200 }, (_, index) => deployment(`app-${index}`, 3)))

    expect(result.graph.nodes.filter((node) => node.kind === 'PodGroup')).toHaveLength(200)
    expect(result.graph.nodes.filter((node) => node.kind === 'Pod')).toHaveLength(0)
    expect(result.diagnostics.filter((diagnostic) => diagnostic.severity === 'warning')).toEqual([])
  })

  it('gives a 12-replica StatefulSet one group whose claim links start at the group', () => {
    const result = analyze([{
      apiVersion: 'apps/v1',
      kind: 'StatefulSet',
      metadata: { name: 'db' },
      spec: {
        replicas: 12,
        serviceName: 'db',
        selector: { matchLabels: { app: 'db' } },
        volumeClaimTemplates: [{ metadata: { name: 'data' }, spec: { accessModes: ['ReadWriteOnce'] } }],
        template: { metadata: { labels: { app: 'db' } }, spec: { containers: [{ name: 'db', image: 'postgres' }] } },
      },
    }])
    const groups = result.graph.nodes.filter((node) => node.kind === 'PodGroup')
    const group = groups[0]!
    const claimEdges = result.graph.edges.filter((edge) => edge.label === 'uses volumeClaimTemplate')

    expect(groups).toHaveLength(1)
    expect(group.members).toHaveLength(12)
    expect(group.members?.[0]?.id).toMatch(/\/ordinal-0$/) // members keep their ids
    expect(result.graph.nodes.filter((node) => node.kind === 'Pod')).toHaveLength(0)
    expect(claimEdges).toHaveLength(12)
    expect(claimEdges.every((edge) => edge.source === group.id)).toBe(true)
    expect(new Set(claimEdges.map((edge) => edge.target)).size).toBe(12)
  })

  it('shows a Service on a capped workload as info, not as a missing-Pods warning', () => {
    const result = analyze([
      ...Array.from({ length: 10 }, (_, index) => deployment(`app-${index + 1}`, 500)),
      deployment('app-11', 500),
      { apiVersion: 'v1', kind: 'Service', metadata: { name: 'app-11' }, spec: { selector: { app: 'app-11' }, ports: [{ port: 80 }] } },
    ])
    const info = result.diagnostics.find((diagnostic) => diagnostic.id.startsWith('service-pods-not-drawn-'))

    expect(info?.severity).toBe('info')
    expect(info?.message).toMatch(/^Service "[^"]*app-11" selects the Pods of Deployment "[^"]*app-11"; they are not drawn because this project has more than 5,000 expected Pods\.$/)
    expect(result.diagnostics.some((diagnostic) => diagnostic.id.startsWith('service-no-matching-pods-'))).toBe(false)
  })
})
