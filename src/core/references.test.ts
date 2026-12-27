// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { stringify } from 'yaml'
import { analyzeManifestSet } from './index'

function analyze(values: Record<string, unknown>[]) {
  return analyzeManifestSet([{ fileName: 'fixture.yaml', source: values.map((value) => stringify(value)).join('---\n') }])
}

function targets(result: ReturnType<typeof analyze>, type?: string) {
  return result.graph.edges.filter((edge) => !type || edge.type === type).map((edge) => edge.target)
}

describe('explicit and unresolved references', () => {
  it('resolves Pod configuration, identity, storage, and Node references without exposing Secret values', () => {
    const result = analyze([
      { apiVersion: 'v1', kind: 'Pod', metadata: { name: 'app' }, spec: {
        serviceAccountName: 'builder', nodeName: 'worker',
        volumes: [
          { name: 'config', configMap: { name: 'settings' } },
          { name: 'token', secret: { secretName: 'credentials' } },
          { name: 'data', persistentVolumeClaim: { claimName: 'data' } },
        ],
        containers: [{ name: 'app', image: 'nginx', env: [{ name: 'MODE', valueFrom: { configMapKeyRef: { name: 'settings', key: 'mode' } } }] }],
      } },
      { apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: 'settings' } },
      { apiVersion: 'v1', kind: 'Secret', metadata: { name: 'credentials' }, stringData: { password: 'PRIVATE_SENTINEL' } },
      { apiVersion: 'v1', kind: 'PersistentVolumeClaim', metadata: { name: 'data' } },
      { apiVersion: 'v1', kind: 'ServiceAccount', metadata: { name: 'builder' } },
      { apiVersion: 'v1', kind: 'Node', metadata: { name: 'worker' } },
    ])

    expect(targets(result, 'explicit')).toEqual(expect.arrayContaining([
      '/ConfigMap/default/settings', '/Secret/default/credentials', '/PersistentVolumeClaim/default/data',
      '/ServiceAccount/default/builder', '/Node/<cluster>/worker',
    ]))
    expect(JSON.stringify(result.graph)).not.toContain('PRIVATE_SENTINEL')
  })

  it('marks a missing target and a wrong namespace as unresolved with the exact wording', () => {
    const missing = analyze([
      { apiVersion: 'v1', kind: 'Pod', metadata: { name: 'app' }, spec: { volumes: [{ name: 'config', configMap: { name: 'settings' } }] } },
    ])
    expect(missing.graph.edges.some((edge) => edge.type === 'unresolved' && edge.label === 'not found in this project')).toBe(true)
    expect(missing.diagnostics.some((diagnostic) => diagnostic.message.includes('not found in this project'))).toBe(true)

    const wrongNamespace = analyze([
      { apiVersion: 'v1', kind: 'Pod', metadata: { name: 'app', namespace: 'team-a' }, spec: { serviceAccountName: 'builder' } },
      { apiVersion: 'v1', kind: 'ServiceAccount', metadata: { name: 'builder', namespace: 'team-b' } },
    ])
    expect(wrongNamespace.graph.edges.some((edge) => edge.type === 'unresolved')).toBe(true)
  })

  const podSpec = {
    serviceAccountName: 'builder',
    volumes: [
      { name: 'config', configMap: { name: 'settings' } },
      { name: 'data', persistentVolumeClaim: { claimName: 'data' } },
      { name: 'bundle', projected: { sources: [{ secret: { name: 'credentials' } }] } },
    ],
    containers: [{ name: 'app', image: 'nginx', envFrom: [{ configMapRef: { name: 'settings' } }] }],
  }
  const template = { metadata: { labels: { app: 'web' } }, spec: podSpec }
  const selector = { matchLabels: { app: 'web' } }
  const needed = [
    { apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: 'settings' } },
    { apiVersion: 'v1', kind: 'Secret', metadata: { name: 'credentials' } },
    { apiVersion: 'v1', kind: 'PersistentVolumeClaim', metadata: { name: 'data' } },
    { apiVersion: 'v1', kind: 'ServiceAccount', metadata: { name: 'builder' } },
  ]

  it.each([
    ['apps/v1', 'Deployment', { replicas: 1, selector, template }],
    ['apps/v1', 'StatefulSet', { replicas: 1, selector, template }],
    ['apps/v1', 'DaemonSet', { selector, template }],
    ['apps/v1', 'ReplicaSet', { replicas: 1, selector, template }],
    ['batch/v1', 'Job', { template }],
    ['batch/v1', 'CronJob', { schedule: '0 0 * * *', jobTemplate: { spec: { template } } }],
  ])('connects a %s %s to everything its Pod template uses, once each', (apiVersion, kind, spec) => {
    const workload = { apiVersion, kind, metadata: { name: 'web' }, spec }
    const complete = analyze([workload, ...needed])
    const sourceId = `${apiVersion.split('/')[0]}/${kind}/default/web`
    expect(complete.graph.edges.filter((edge) => edge.source === sourceId && edge.type === 'explicit').map((edge) => edge.target).sort()).toEqual([
      '/ConfigMap/default/settings', '/PersistentVolumeClaim/default/data', '/Secret/default/credentials', '/ServiceAccount/default/builder',
    ])
    expect(complete.graph.edges.filter((edge) => edge.type === 'unresolved')).toEqual([])

    const incomplete = analyze([workload])
    expect(incomplete.graph.edges.filter((edge) => edge.source === sourceId && edge.type === 'unresolved')).toHaveLength(needed.length)
    expect(incomplete.graph.diagnostics.filter((diagnostic) => diagnostic.message.includes('ConfigMap "settings"'))).toHaveLength(1)
  })

  it('does not report configuration that Kubernetes treats as optional', () => {
    const result = analyze([{ apiVersion: 'v1', kind: 'Pod', metadata: { name: 'app' }, spec: {
      volumes: [{ name: 'config', configMap: { name: 'settings', optional: true } }, { name: 'token', secret: { secretName: 'token', optional: true } }],
      containers: [{ name: 'app', image: 'nginx', env: [{ name: 'MODE', valueFrom: { configMapKeyRef: { name: 'mode', key: 'mode', optional: true } } }] }],
    } }])
    expect(result.graph.edges.filter((edge) => edge.type === 'unresolved')).toEqual([])
  })

  it('does not report the certificate ConfigMap that Kubernetes puts in every namespace', () => {
    const result = analyze([
      { apiVersion: 'v1', kind: 'Pod', metadata: { name: 'app' }, spec: { volumes: [
        { name: 'token', projected: { sources: [
          { serviceAccountToken: { path: 'token' } },
          { configMap: { name: 'kube-root-ca.crt', items: [{ key: 'ca.crt', path: 'ca.crt' }] } },
        ] } },
      ] } },
    ])
    expect(targets(result, 'unresolved')).toEqual([])
    expect(result.diagnostics.filter(({ message }) => message.includes('not found in this project'))).toEqual([])
  })

  it('connects a StatefulSet to its governing Service', () => {
    const result = analyze([
      { apiVersion: 'apps/v1', kind: 'StatefulSet', metadata: { name: 'db' }, spec: { serviceName: 'db', replicas: 1, selector, template: { metadata: { labels: { app: 'web' } }, spec: { containers: [] } } } },
      { apiVersion: 'v1', kind: 'Service', metadata: { name: 'db' }, spec: { clusterIP: 'None', selector: { app: 'web' }, ports: [{ port: 80 }] } },
    ])
    expect(targets(result, 'explicit')).toContain('/Service/default/db')
  })

  it('matches a policy to a Deployment large enough to be drawn as a Pod group', () => {
    const result = analyze([
      { apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: 'web' }, spec: { replicas: 20, selector, template: { metadata: { labels: { app: 'web' } }, spec: { containers: [] } } } },
      { apiVersion: 'networking.k8s.io/v1', kind: 'NetworkPolicy', metadata: { name: 'web-only' }, spec: { podSelector: selector } },
    ])
    expect(targets(result, 'selector')).toEqual(['apps/Deployment/default/web/expected-pod-group'])
    expect(result.graph.edges.filter((edge) => edge.type === 'unresolved')).toEqual([])
  })

  it('resolves Ingress backends and requires a ReferenceGrant for cross-namespace route backends', () => {
    const ingress = analyze([
      { apiVersion: 'networking.k8s.io/v1', kind: 'Ingress', metadata: { name: 'public' }, spec: {
        defaultBackend: { service: { name: 'api', port: { number: 80 } } },
      } },
      { apiVersion: 'v1', kind: 'Service', metadata: { name: 'api' } },
    ])
    expect(targets(ingress, 'explicit')).toContain('/Service/default/api')

    const route = {
      apiVersion: 'gateway.networking.k8s.io/v1', kind: 'HTTPRoute', metadata: { name: 'api', namespace: 'team-a' },
      spec: { backendRefs: [{ name: 'api', namespace: 'team-b' }] },
    }
    const service = { apiVersion: 'v1', kind: 'Service', metadata: { name: 'api', namespace: 'team-b' } }
    const withoutGrant = analyze([route, service])
    expect(withoutGrant.diagnostics.some((diagnostic) => diagnostic.message.includes('ReferenceGrant not found in this project'))).toBe(true)

    const grant = {
      apiVersion: 'gateway.networking.k8s.io/v1beta1', kind: 'ReferenceGrant', metadata: { name: 'allow-api', namespace: 'team-b' },
      spec: {
        from: [{ group: 'gateway.networking.k8s.io', kind: 'HTTPRoute', namespace: 'team-a' }],
        to: [{ group: '', kind: 'Service', name: 'api' }],
      },
    }
    const withGrant = analyze([route, service, grant])
    expect(targets(withGrant, 'explicit')).toContain('/Service/team-b/api')
  })

  it('resolves RBAC subjects and HPA scale targets', () => {
    const result = analyze([
      { apiVersion: 'rbac.authorization.k8s.io/v1', kind: 'RoleBinding', metadata: { name: 'read-config' }, spec: {
        roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'Role', name: 'read-config' },
        subjects: [{ kind: 'ServiceAccount', name: 'reader' }],
      } },
      { apiVersion: 'rbac.authorization.k8s.io/v1', kind: 'Role', metadata: { name: 'read-config' } },
      { apiVersion: 'v1', kind: 'ServiceAccount', metadata: { name: 'reader' } },
      { apiVersion: 'autoscaling/v2', kind: 'HorizontalPodAutoscaler', metadata: { name: 'web' }, spec: {
        scaleTargetRef: { apiVersion: 'apps/v1', kind: 'Deployment', name: 'web' }, maxReplicas: 5,
      } },
      { apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: 'web' }, spec: {
        selector: { matchLabels: { app: 'web' } }, template: { metadata: { labels: { app: 'web' } }, spec: { containers: [] } },
      } },
    ])
    expect(targets(result, 'explicit')).toEqual(expect.arrayContaining([
      'rbac.authorization.k8s.io/Role/default/read-config', '/ServiceAccount/default/reader', 'apps/Deployment/default/web',
    ]))
  })

  it('matches NetworkPolicy Pods by selector and reports no-match selectors', () => {
    const deployment = { apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: 'web' }, spec: {
      replicas: 2, selector: { matchLabels: { app: 'web' } }, template: { metadata: { labels: { app: 'web' } }, spec: { containers: [] } },
    } }
    const policy = { apiVersion: 'networking.k8s.io/v1', kind: 'NetworkPolicy', metadata: { name: 'web-only' }, spec: {
      podSelector: { matchLabels: { app: 'web' } },
    } }
    const matching = analyze([deployment, policy])
    expect(targets(matching, 'selector').filter((target) => target.includes('expected-pod'))).toHaveLength(2)

    const missing = analyze([{ ...policy, spec: { podSelector: { matchLabels: { app: 'missing' } } } }])
    expect(missing.graph.edges.some((edge) => edge.type === 'unresolved')).toBe(true)
  })

  it('resolves PVC, PV, and VolumeAttachment references while respecting optional volumeName', () => {
    const result = analyze([
      { apiVersion: 'v1', kind: 'PersistentVolumeClaim', metadata: { name: 'data' }, spec: { volumeName: 'pv-data' } },
      { apiVersion: 'v1', kind: 'PersistentVolume', metadata: { name: 'pv-data' } },
      { apiVersion: 'storage.k8s.io/v1', kind: 'VolumeAttachment', metadata: { name: 'attach-data' }, spec: {
        attacher: 'csi.example.com', source: { persistentVolumeName: 'pv-data' }, nodeName: 'worker',
      } },
      { apiVersion: 'v1', kind: 'Node', metadata: { name: 'worker' } },
      { apiVersion: 'v1', kind: 'PersistentVolumeClaim', metadata: { name: 'unbound' } },
    ])
    expect(targets(result, 'explicit')).toEqual(expect.arrayContaining([
      '/PersistentVolume/<cluster>/pv-data', '/Node/<cluster>/worker',
    ]))
    expect(result.graph.edges.filter((edge) => edge.type === 'unresolved')).toHaveLength(0)
  })

  it('links CRDs to matching custom resources without inventing schemas', () => {
    const result = analyze([
      { apiVersion: 'apiextensions.k8s.io/v1', kind: 'CustomResourceDefinition', metadata: { name: 'widgets.example.com' }, spec: {
        group: 'example.com', names: { kind: 'Widget' },
      } },
      { apiVersion: 'example.com/v1', kind: 'Widget', metadata: { name: 'sample', namespace: 'default' } },
    ])
    expect(targets(result, 'inferred')).toContain('example.com/Widget/default/sample')
  })
})

describe('workload expansion and scheduling', () => {
  it('expands ReplicaSet Pods and Jobs but does not invent CronJob Pods', () => {
    const result = analyze([
      { apiVersion: 'apps/v1', kind: 'ReplicaSet', metadata: { name: 'web' }, spec: {
        replicas: 2, selector: { matchLabels: { app: 'web' } }, template: { metadata: { labels: { app: 'web' } }, spec: { containers: [] } },
      } },
      { apiVersion: 'batch/v1', kind: 'Job', metadata: { name: 'migrate' }, spec: {
        completions: 3, parallelism: 2, template: { metadata: { labels: { app: 'migrate' } }, spec: { containers: [] } },
      } },
      { apiVersion: 'batch/v1', kind: 'CronJob', metadata: { name: 'nightly' }, spec: {
        schedule: '0 0 * * *', jobTemplate: { spec: { template: { metadata: { labels: { app: 'nightly' } }, spec: { containers: [] } } } },
      } },
    ])
    expect(result.graph.nodes.filter((node) => node.kind === 'Pod')).toHaveLength(5)
    expect(result.graph.nodes.filter((node) => node.kind === 'Pod').some((node) => node.name.includes('nightly'))).toBe(false)
  })

  it('creates StatefulSet ordinals and per-ordinal volume claims', () => {
    const result = analyze([
      { apiVersion: 'apps/v1', kind: 'StatefulSet', metadata: { name: 'db' }, spec: {
        replicas: 2, serviceName: 'db', selector: { matchLabels: { app: 'db' } },
        volumeClaimTemplates: [{ metadata: { name: 'data' }, spec: { accessModes: ['ReadWriteOnce'], resources: { requests: { storage: '1Gi' } } } }],
        template: { metadata: { labels: { app: 'db' } }, spec: { containers: [] } },
      } },
    ])
    expect(result.graph.nodes.filter((node) => node.kind === 'Pod').map((node) => node.name)).toEqual(['db-0', 'db-1'])
    expect(result.graph.nodes.filter((node) => node.kind === 'PersistentVolumeClaim').map((node) => node.name)).toEqual(['data-db-0', 'data-db-1'])
  })

  it('places DaemonSet Pods only on eligible declared Nodes and invents none without Nodes', () => {
    const daemonset = { apiVersion: 'apps/v1', kind: 'DaemonSet', metadata: { name: 'agent' }, spec: {
      selector: { matchLabels: { app: 'agent' } },
      template: { metadata: { labels: { app: 'agent' } }, spec: {
        nodeSelector: { zone: 'a' }, tolerations: [{ key: 'dedicated', operator: 'Equal', value: 'agent', effect: 'NoSchedule' }],
        containers: [],
      } },
    } }
    const result = analyze([
      daemonset,
      { apiVersion: 'v1', kind: 'Node', metadata: { name: 'a', labels: { zone: 'a' } }, spec: {
        taints: [{ key: 'dedicated', value: 'agent', effect: 'NoSchedule' }],
      } },
      { apiVersion: 'v1', kind: 'Node', metadata: { name: 'b', labels: { zone: 'b' } } },
    ])
    expect(result.graph.nodes.filter((node) => node.kind === 'Pod')).toHaveLength(1)
    expect(result.graph.nodes[0]?.name).toContain('a')

    const noNodes = analyze([daemonset])
    expect(noNodes.graph.nodes.filter((node) => node.kind === 'Pod')).toHaveLength(0)
    expect(noNodes.diagnostics.some((diagnostic) => diagnostic.message.includes('no declared eligible Nodes'))).toBe(true)
  })
})

describe('selectors that match no drawn Pod', () => {
  it('adds nothing for an empty podSelector, which selects every Pod in the namespace', () => {
    const result = analyze([
      { apiVersion: 'networking.k8s.io/v1', kind: 'NetworkPolicy', metadata: { name: 'open', namespace: 'web' }, spec: { podSelector: {} } },
    ])

    expect(result.diagnostics.some((diagnostic) => diagnostic.message.includes('not found in this project'))).toBe(false)
  })

  it('links an empty podSelector to its declared Namespace instead of to every Pod', () => {
    const result = analyze([
      { apiVersion: 'v1', kind: 'Namespace', metadata: { name: 'web' } },
      { apiVersion: 'v1', kind: 'Pod', metadata: { name: 'app', namespace: 'web', labels: { app: 'x' } }, spec: { containers: [{ name: 'c', image: 'nginx' }] } },
      { apiVersion: 'networking.k8s.io/v1', kind: 'NetworkPolicy', metadata: { name: 'open', namespace: 'web' }, spec: { podSelector: {} } },
    ])
    const edge = result.graph.edges.find((candidate) => candidate.label === 'applies to all Pods in')

    expect(edge?.explanation).toBe('NetworkPolicy "web/open" has an empty podSelector, so it applies to every Pod in Namespace "web".')
    expect(result.graph.nodes.find((node) => node.id === edge?.target)?.kind).toBe('Namespace')
    expect(result.graph.edges.filter((candidate) => candidate.source === edge?.source && candidate.type === 'selector')).toEqual([])
  })

  it('adds nothing when a DaemonSet with no declared Nodes has Pod labels that match the selector', () => {
    const result = analyze([
      { apiVersion: 'apps/v1', kind: 'DaemonSet', metadata: { name: 'agent', namespace: 'kube-system' }, spec: {
        selector: { matchLabels: { app: 'agent' } },
        template: { metadata: { labels: { app: 'agent' } }, spec: { containers: [{ name: 'a', image: 'agent' }] } },
      } },
      { apiVersion: 'networking.k8s.io/v1', kind: 'NetworkPolicy', metadata: { name: 'agent', namespace: 'kube-system' }, spec: {
        podSelector: { matchLabels: { app: 'agent' } },
      } },
    ])

    expect(result.diagnostics.some((diagnostic) => diagnostic.message.includes('not found in this project'))).toBe(false)
  })
})

describe('named selector references', () => {
  it('keeps the selector type when the target is named, and the Service it selects is drawn', () => {
    const result = analyze([
      { apiVersion: 'monitoring.coreos.com/v1', kind: 'ServiceMonitor', metadata: { name: 'web', namespace: 'default' }, spec: { selector: { matchLabels: { app: 'api' } } } },
      { apiVersion: 'v1', kind: 'Service', metadata: { name: 'api', labels: { app: 'api' } }, spec: { ports: [{ port: 80 }] } },
    ])
    const edge = result.graph.edges.find((candidate) => candidate.label === 'monitors')
    expect(edge?.type).toBe('selector')
    expect(result.graph.nodes.find((node) => node.id === edge?.target)?.kind).toBe('Service')
  })
})
