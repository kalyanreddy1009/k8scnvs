// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { stringify } from 'yaml'
import { analyzeManifest, analyzeManifestSet } from '../../index'
import { getKindModule } from '../../registry'
import { selectorFrom } from './lookup'
import type { ManifestSource } from '../../model'

type Doc = Record<string, unknown>
interface Fixture {
  namespace?: string
  labels?: Record<string, string>
  spec?: unknown
}

function resource(apiVersion: string, kind: string, name: string, fixture: Fixture = {}): Doc {
  const metadata: Doc = { name }
  if (fixture.namespace) metadata.namespace = fixture.namespace
  if (fixture.labels) metadata.labels = fixture.labels
  return fixture.spec === undefined ? { apiVersion, kind, metadata } : { apiVersion, kind, metadata, spec: fixture.spec }
}

/** Files hold at most 1,000 documents, so large fixtures are split across several files. */
const DOCUMENTS_PER_FILE = 500

function sources(docs: Doc[]): ManifestSource[] {
  const files: ManifestSource[] = []
  for (let start = 0; start < docs.length; start += DOCUMENTS_PER_FILE) {
    const chunk = docs.slice(start, start + DOCUMENTS_PER_FILE)
    files.push({ fileName: `fixture-${files.length}.yaml`, source: chunk.map((doc) => stringify(doc)).join('---\n') })
  }
  return files
}

function analyze(docs: Doc[]) {
  return analyzeManifestSet(sources(docs))
}

/** Edges as "Kind/name -label-> Kind/name", sorted. Inferred controller edges are not platform links, so they are left out. */
function links(result: Pick<ReturnType<typeof analyze>, 'graph'>): string[] {
  const nodes = new Map(result.graph.nodes.map((node) => [node.id, node]))
  return result.graph.edges
    .filter((edge) => edge.type !== 'unresolved' && edge.type !== 'inferred')
    .map((edge) => {
      const source = nodes.get(edge.source)
      const target = nodes.get(edge.target)
      return `${source?.kind}/${source?.name} -${edge.label}-> ${target?.kind}/${target?.name}`
    })
    .sort()
}

function expectNoMissingTargetNoise(result: ReturnType<typeof analyze>) {
  expect(result.graph.nodes.some((node) => node.kind === 'UnresolvedReference')).toBe(false)
  expect(result.diagnostics.some((diagnostic) => diagnostic.message.includes('not found in this project'))).toBe(false)
}

const FLEET = 'fleet.cattle.io/v1alpha1'
const ARGO = 'argoproj.io/v1alpha1'
const CAPI = 'cluster.x-k8s.io/v1beta2'
const CONTROL_PLANE = 'controlplane.cluster.x-k8s.io/v1beta2'
const FLUX_KUSTOMIZE = 'kustomize.toolkit.fluxcd.io/v1'
const FLUX_HELM = 'helm.toolkit.fluxcd.io/v2'
const FLUX_SOURCE = 'source.toolkit.fluxcd.io/v1'
const MONITOR = 'monitoring.coreos.com/v1'
const ISTIO = 'networking.istio.io/v1'
const CERT = 'cert-manager.io/v1'

describe('Fleet links', () => {
  it.each<[string, Doc[], string[]]>([
    ['GitRepo targets by name, selector, and group in its namespace', [
      resource(FLEET, 'GitRepo', 'web', { namespace: 'fleet-default', spec: { repo: 'https://example.com/r.git', targets: [
        { clusterName: 'prod' }, { clusterSelector: { matchLabels: { env: 'staging' } } }, { clusterGroup: 'all' },
      ] } }),
      resource(FLEET, 'Cluster', 'prod', { namespace: 'fleet-default', labels: { env: 'prod' } }),
      resource(FLEET, 'Cluster', 'staging', { namespace: 'fleet-default', labels: { env: 'staging' } }),
      resource(FLEET, 'ClusterGroup', 'all', { namespace: 'fleet-default' }),
    ], [
      'GitRepo/web -deploys to-> Cluster/prod',
      'GitRepo/web -deploys to-> Cluster/staging',
      'GitRepo/web -deploys to-> ClusterGroup/all',
    ]],
    ['a target with a name and a selector means the cluster that matches both', [
      resource(FLEET, 'GitRepo', 'web', { namespace: 'fleet-default', spec: { targets: [
        { clusterName: 'prod-a', clusterSelector: { matchLabels: { env: 'prod' } } },
      ] } }),
      resource(FLEET, 'Cluster', 'prod-a', { namespace: 'fleet-default', labels: { env: 'prod' } }),
      resource(FLEET, 'Cluster', 'prod-b', { namespace: 'fleet-default', labels: { env: 'prod' } }),
    ], ['GitRepo/web -deploys to-> Cluster/prod-a']],
    ['a target named twice links once', [
      resource(FLEET, 'GitRepo', 'web', { namespace: 'fleet-default', spec: { targets: [{ clusterName: 'prod' }, { clusterName: 'prod' }] } }),
      resource(FLEET, 'Cluster', 'prod', { namespace: 'fleet-default' }),
    ], ['GitRepo/web -deploys to-> Cluster/prod']],
    ['a Bundle selector links only the cluster with the right labels, in its namespace', [
      resource(FLEET, 'Bundle', 'app', { namespace: 'fleet-default', spec: { targets: [{ clusterSelector: { matchLabels: { env: 'prod' } } }] } }),
      resource(FLEET, 'Cluster', 'prod-a', { namespace: 'fleet-default', labels: { env: 'prod' } }),
      resource(FLEET, 'Cluster', 'dev', { namespace: 'fleet-default', labels: { env: 'dev' } }),
      resource(FLEET, 'Cluster', 'prod-c', { namespace: 'other', labels: { env: 'prod' } }),
    ], ['Bundle/app -deploys to-> Cluster/prod-a']],
    ['ClusterGroup selects clusters and Cluster reads its kubeconfig Secret', [
      resource(FLEET, 'ClusterGroup', 'all', { namespace: 'fleet-default', spec: { selector: { matchLabels: { env: 'prod' } } } }),
      resource(FLEET, 'Cluster', 'prod-a', { namespace: 'fleet-default', labels: { env: 'prod' }, spec: { kubeConfigSecret: 'prod-kubeconfig' } }),
      resource(FLEET, 'Cluster', 'dev', { namespace: 'fleet-default', labels: { env: 'dev' } }),
      resource('v1', 'Secret', 'prod-kubeconfig', { namespace: 'fleet-default' }),
    ], ['Cluster/prod-a -signs in with-> Secret/prod-kubeconfig', 'ClusterGroup/all -groups-> Cluster/prod-a']],
  ])('%s', (_name, docs, expected) => {
    expect(links(analyze(docs))).toEqual([...expected].sort())
  })
})

describe('Argo CD links', () => {
  it.each<[string, Doc[], string[]]>([
    ['Application belongs to its project and deploys into an in-cluster Namespace', [
      resource(ARGO, 'Application', 'web', { namespace: 'argocd', spec: { project: 'team', destination: { server: 'https://kubernetes.default.svc', namespace: 'web' } } }),
      resource(ARGO, 'AppProject', 'team', { namespace: 'argocd' }),
      resource('v1', 'Namespace', 'web'),
    ], ['Application/web -belongs to-> AppProject/team', 'Application/web -deploys to-> Namespace/web']],
    ['an external cluster does not link the destination namespace', [
      resource(ARGO, 'Application', 'remote', { namespace: 'argocd', spec: { project: 'team', destination: { server: 'https://prod.example.com', namespace: 'web' } } }),
      resource(ARGO, 'AppProject', 'team', { namespace: 'argocd' }),
      resource('v1', 'Namespace', 'web'),
    ], ['Application/remote -belongs to-> AppProject/team']],
    ['the in-cluster name counts as in-cluster', [
      resource(ARGO, 'Application', 'named', { namespace: 'argocd', spec: { destination: { name: 'in-cluster', namespace: 'web' } } }),
      resource('v1', 'Namespace', 'web'),
    ], ['Application/named -deploys to-> Namespace/web']],
    ['ApplicationSet template project belongs to its AppProject', [
      resource('argoproj.io/v1alpha1', 'ApplicationSet', 'set', { namespace: 'argocd', spec: { template: { spec: { project: 'team' } } } }),
      resource(ARGO, 'AppProject', 'team', { namespace: 'argocd' }),
    ], ['ApplicationSet/set -belongs to-> AppProject/team']],
  ])('%s', (_name, docs, expected) => {
    expect(links(analyze(docs))).toEqual([...expected].sort())
  })
})

describe('Cluster API links', () => {
  it.each<[string, Doc[], string[]]>([
    ['Cluster links its control plane, infrastructure, and ClusterClass', [
      resource(CAPI, 'Cluster', 'demo', { namespace: 'default', spec: {
        controlPlaneRef: { apiVersion: CONTROL_PLANE, kind: 'KubeadmControlPlane', name: 'demo-cp' },
        infrastructureRef: { apiGroup: 'infrastructure.cluster.x-k8s.io', kind: 'DockerCluster', name: 'demo' },
        topology: { class: 'quick-start' },
      } }),
      resource('controlplane.cluster.x-k8s.io/v1beta1', 'KubeadmControlPlane', 'demo-cp', { namespace: 'default' }),
      resource('infrastructure.cluster.x-k8s.io/v1beta1', 'DockerCluster', 'demo', { namespace: 'default' }),
      resource(CAPI, 'ClusterClass', 'quick-start', { namespace: 'default' }),
    ], [
      'Cluster/demo -built from-> ClusterClass/quick-start',
      'Cluster/demo -controlled by-> KubeadmControlPlane/demo-cp',
      'Cluster/demo -runs on-> DockerCluster/demo',
    ]],
    ['MachineDeployment belongs to its cluster and names its template and bootstrap', [
      resource(CAPI, 'MachineDeployment', 'md', { namespace: 'default', spec: { clusterName: 'demo', template: { spec: {
        infrastructureRef: { apiGroup: 'infrastructure.cluster.x-k8s.io', kind: 'DockerMachineTemplate', name: 'md-template' },
        bootstrap: { configRef: { apiGroup: 'bootstrap.cluster.x-k8s.io', kind: 'KubeadmConfigTemplate', name: 'md-config' } },
      } } } }),
      resource(CAPI, 'Cluster', 'demo', { namespace: 'default' }),
      resource('infrastructure.cluster.x-k8s.io/v1beta2', 'DockerMachineTemplate', 'md-template', { namespace: 'default' }),
      resource('bootstrap.cluster.x-k8s.io/v1beta2', 'KubeadmConfigTemplate', 'md-config', { namespace: 'default' }),
    ], [
      'MachineDeployment/md -belongs to-> Cluster/demo',
      'MachineDeployment/md -runs on-> DockerMachineTemplate/md-template',
      'MachineDeployment/md -starts with-> KubeadmConfigTemplate/md-config',
    ]],
    ['KubeadmControlPlane runs on its machine template', [
      resource(CONTROL_PLANE, 'KubeadmControlPlane', 'demo-cp', { namespace: 'default', spec: { machineTemplate: {
        infrastructureRef: { apiGroup: 'infrastructure.cluster.x-k8s.io', kind: 'DockerMachineTemplate', name: 'cp-template' },
      } } }),
      resource('infrastructure.cluster.x-k8s.io/v1beta2', 'DockerMachineTemplate', 'cp-template', { namespace: 'default' }),
    ], ['KubeadmControlPlane/demo-cp -runs on-> DockerMachineTemplate/cp-template']],
  ])('%s', (_name, docs, expected) => {
    expect(links(analyze(docs))).toEqual([...expected].sort())
  })
})

describe('Flux links', () => {
  it.each<[string, Doc[], string[]]>([
    ['Kustomization reads its source, waits for another, and deploys to a Namespace', [
      resource(FLUX_KUSTOMIZE, 'Kustomization', 'apps', { namespace: 'flux-system', spec: {
        sourceRef: { kind: 'GitRepository', name: 'repo', namespace: 'flux-system' },
        dependsOn: [{ name: 'infra' }],
        targetNamespace: 'apps',
      } }),
      resource(FLUX_KUSTOMIZE, 'Kustomization', 'infra', { namespace: 'flux-system' }),
      resource(FLUX_SOURCE, 'GitRepository', 'repo', { namespace: 'flux-system', spec: { url: 'https://example.com/r.git', secretRef: { name: 'git-creds' } } }),
      resource('v1', 'Secret', 'git-creds', { namespace: 'flux-system' }),
      resource('v1', 'Namespace', 'apps'),
    ], [
      'GitRepository/repo -signs in with-> Secret/git-creds',
      'Kustomization/apps -deploys to-> Namespace/apps',
      'Kustomization/apps -reads from-> GitRepository/repo',
      'Kustomization/apps -waits for-> Kustomization/infra',
    ]],
    ['HelmRelease reads chart sources, values, and dependencies', [
      resource(FLUX_HELM, 'HelmRelease', 'web', { namespace: 'apps', spec: {
        chart: { spec: { sourceRef: { kind: 'HelmRepository', name: 'charts', namespace: 'flux-system' } } },
        valuesFrom: [{ kind: 'ConfigMap', name: 'values' }, { kind: 'Secret', name: 'vals' }],
        dependsOn: [{ name: 'db' }],
      } }),
      resource(FLUX_HELM, 'HelmRelease', 'db', { namespace: 'apps' }),
      resource(FLUX_HELM, 'HelmRelease', 'oci-app', { namespace: 'apps', spec: { chartRef: { kind: 'OCIRepository', name: 'oci-chart', namespace: 'flux-system' } } }),
      resource(FLUX_SOURCE, 'HelmRepository', 'charts', { namespace: 'flux-system', spec: { url: 'https://example.com/charts', secretRef: { name: 'chart-creds' } } }),
      resource(FLUX_SOURCE, 'OCIRepository', 'oci-chart', { namespace: 'flux-system' }),
      resource('v1', 'Secret', 'chart-creds', { namespace: 'flux-system' }),
      resource('v1', 'ConfigMap', 'values', { namespace: 'apps' }),
      resource('v1', 'Secret', 'vals', { namespace: 'apps' }),
    ], [
      'HelmRelease/oci-app -reads from-> OCIRepository/oci-chart',
      'HelmRelease/web -configured by-> ConfigMap/values',
      'HelmRelease/web -configured by-> Secret/vals',
      'HelmRelease/web -reads from-> HelmRepository/charts',
      'HelmRelease/web -waits for-> HelmRelease/db',
      'HelmRepository/charts -signs in with-> Secret/chart-creds',
    ]],
    ['HelmChart reads its GitRepository', [
      resource(FLUX_SOURCE, 'HelmChart', 'chart', { namespace: 'flux-system', spec: { sourceRef: { kind: 'GitRepository', name: 'repo' } } }),
      resource(FLUX_SOURCE, 'GitRepository', 'repo', { namespace: 'flux-system' }),
    ], ['HelmChart/chart -reads from-> GitRepository/repo']],
  ])('%s', (_name, docs, expected) => {
    expect(links(analyze(docs))).toEqual([...expected].sort())
  })
})

describe('Prometheus Operator links', () => {
  const api = { app: 'api' }
  it.each<[string, Doc[], string[]]>([
    ['ServiceMonitor monitors matching Services in its own namespace', [
      resource(MONITOR, 'ServiceMonitor', 'web', { namespace: 'web', spec: { selector: { matchLabels: api } } }),
      resource('v1', 'Service', 'api', { namespace: 'web', labels: api, spec: { ports: [{ port: 80 }] } }),
      resource('v1', 'Service', 'db', { namespace: 'web', labels: { app: 'db' }, spec: { ports: [{ port: 80 }] } }),
      resource('v1', 'Service', 'api-other', { namespace: 'other', labels: api, spec: { ports: [{ port: 80 }] } }),
    ], ['ServiceMonitor/web -monitors-> Service/api']],
    ['ServiceMonitor with any namespace reaches every namespace', [
      resource(MONITOR, 'ServiceMonitor', 'web', { namespace: 'web', spec: { selector: { matchLabels: api }, namespaceSelector: { any: true } } }),
      resource('v1', 'Service', 'api', { namespace: 'web', labels: api }),
      resource('v1', 'Service', 'api-other', { namespace: 'other', labels: api }),
    ], ['ServiceMonitor/web -monitors-> Service/api', 'ServiceMonitor/web -monitors-> Service/api-other']],
    ['ServiceMonitor matchNames reaches only the named namespaces', [
      resource(MONITOR, 'ServiceMonitor', 'web', { namespace: 'web', spec: { selector: { matchLabels: api }, namespaceSelector: { matchNames: ['other'] } } }),
      resource('v1', 'Service', 'api', { namespace: 'web', labels: api }),
      resource('v1', 'Service', 'api-other', { namespace: 'other', labels: api }),
    ], ['ServiceMonitor/web -monitors-> Service/api-other']],
    ['an empty selector monitors every Service in its namespace', [
      resource(MONITOR, 'ServiceMonitor', 'web', { namespace: 'web', spec: { selector: {} } }),
      resource('v1', 'Service', 'api', { namespace: 'web', labels: api }),
      resource('v1', 'Service', 'db', { namespace: 'web', labels: { app: 'db' } }),
    ], ['ServiceMonitor/web -monitors-> Service/api', 'ServiceMonitor/web -monitors-> Service/db']],
    ['an absent selector monitors nothing', [
      resource(MONITOR, 'ServiceMonitor', 'web', { namespace: 'web', spec: { endpoints: [{ port: 'http' }] } }),
      resource('v1', 'Service', 'api', { namespace: 'web', labels: api }),
    ], []],
    ['PodMonitor monitors matching Pods in its namespace', [
      resource(MONITOR, 'PodMonitor', 'pods', { namespace: 'web', spec: { selector: { matchLabels: api } } }),
      resource('v1', 'Pod', 'api-1', { namespace: 'web', labels: api, spec: { containers: [{ name: 'c', image: 'nginx' }] } }),
      resource('v1', 'Pod', 'db-1', { namespace: 'web', labels: { app: 'db' }, spec: { containers: [{ name: 'c', image: 'nginx' }] } }),
    ], ['PodMonitor/pods -monitors-> Pod/api-1']],
    ['Prometheus collects ServiceMonitors chosen by label and alerts through an Alertmanager Service', [
      resource(MONITOR, 'Prometheus', 'main', { namespace: 'monitoring', spec: {
        serviceMonitorSelector: { matchLabels: { team: 'web' } },
        serviceMonitorNamespaceSelector: {},
        alerting: { alertmanagers: [{ name: 'alertmanager-operated', namespace: 'monitoring', port: 'web' }] },
      } }),
      resource(MONITOR, 'ServiceMonitor', 'web', { namespace: 'web', labels: { team: 'web' } }),
      resource(MONITOR, 'ServiceMonitor', 'other', { namespace: 'web', labels: { team: 'dev' } }),
      resource('v1', 'Service', 'alertmanager-operated', { namespace: 'monitoring' }),
    ], [
      'Prometheus/main -alerts through-> Service/alertmanager-operated',
      'Prometheus/main -collects from-> ServiceMonitor/web',
    ]],
    ['Prometheus namespace selector keeps only declared Namespaces with those labels', [
      resource(MONITOR, 'Prometheus', 'main', { namespace: 'monitoring', spec: {
        serviceMonitorSelector: { matchLabels: { team: 'web' } },
        serviceMonitorNamespaceSelector: { matchLabels: { monitored: 'yes' } },
      } }),
      resource('v1', 'Namespace', 'team-a', { labels: { monitored: 'yes' } }),
      resource('v1', 'Namespace', 'team-b'),
      resource(MONITOR, 'ServiceMonitor', 'sm', { namespace: 'team-a', labels: { team: 'web' } }),
      resource(MONITOR, 'ServiceMonitor', 'sm2', { namespace: 'team-b', labels: { team: 'web' } }),
    ], ['Prometheus/main -collects from-> ServiceMonitor/sm']],
  ])('%s', (_name, docs, expected) => {
    expect(links(analyze(docs))).toEqual([...expected].sort())
  })

  it('links 300 ServiceMonitors to 2,000 Services without searching all of them each time', () => {
    const docs: Doc[] = []
    for (let index = 0; index < 2000; index += 1) {
      docs.push(resource('v1', 'Service', `svc-${index}`, { namespace: 'web', labels: { app: `svc-${index}` }, spec: { ports: [{ port: 80 }] } }))
    }
    for (let index = 0; index < 300; index += 1) {
      docs.push(resource(MONITOR, 'ServiceMonitor', `sm-${index}`, { namespace: 'web', spec: { selector: { matchLabels: { app: `svc-${index}` } } } }))
    }
    const result = analyzeManifestSet(sources(docs))
    expect(result.graph.edges.filter((edge) => edge.label === 'monitors')).toHaveLength(300)

    // Only the linking is timed. Parsing 2,300 documents takes most of a run and varies with the machine.
    const monitors = result.resources.filter((candidate) => candidate.kind === 'ServiceMonitor')
    const started = performance.now()
    const found = monitors.flatMap((monitor) => getKindModule(monitor.apiVersion, monitor.kind)!.references(monitor, result.resources))
    expect(found).toHaveLength(300)
    expect(performance.now() - started).toBeLessThan(250)
  })
})

describe('Istio links', () => {
  it.each<[string, Doc[], string[]]>([
    ['VirtualService enters through its gateways and routes to Services by host', [
      resource(ISTIO, 'VirtualService', 'web', { namespace: 'shop', spec: {
        gateways: ['mesh', 'public', 'other/edge'],
        http: [{ route: [{ destination: { host: 'api' } }] }],
        tcp: [{ route: [{ destination: { host: 'db.shop.svc.cluster.local' } }] }],
        tls: [{ route: [{ destination: { host: 'cache.shop' } }] }],
      } }),
      resource(ISTIO, 'Gateway', 'public', { namespace: 'shop' }),
      resource(ISTIO, 'Gateway', 'edge', { namespace: 'other' }),
      resource('v1', 'Service', 'api', { namespace: 'shop' }),
      resource('v1', 'Service', 'db', { namespace: 'shop' }),
      resource('v1', 'Service', 'cache', { namespace: 'shop' }),
    ], [
      'VirtualService/web -enters through-> Gateway/edge',
      'VirtualService/web -enters through-> Gateway/public',
      'VirtualService/web -routes to-> Service/api',
      'VirtualService/web -routes to-> Service/cache',
      'VirtualService/web -routes to-> Service/db',
    ]],
    ['wildcard and external hosts match no Service', [
      resource(ISTIO, 'VirtualService', 'web', { namespace: 'shop', spec: { http: [
        { route: [{ destination: { host: '*.shop.svc.cluster.local' } }] },
        { route: [{ destination: { host: 'api.shop.example.com' } }] },
      ] } }),
      resource('v1', 'Service', 'api', { namespace: 'shop' }),
    ], []],
    ['DestinationRule shapes traffic to the Service its host names', [
      resource(ISTIO, 'DestinationRule', 'dr', { namespace: 'shop', spec: { host: 'api.shop.svc.cluster.local' } }),
      resource('v1', 'Service', 'api', { namespace: 'shop' }),
    ], ['DestinationRule/dr -shapes traffic to-> Service/api']],
  ])('%s', (_name, docs, expected) => {
    expect(links(analyze(docs))).toEqual([...expected].sort())
  })
})

describe('add-on links', () => {
  it.each<[string, Doc[], string[]]>([
    ['Certificate is signed by a ClusterIssuer and stored in a Secret', [
      resource(CERT, 'Certificate', 'site', { namespace: 'web', spec: { secretName: 'site-tls', issuerRef: { kind: 'ClusterIssuer', name: 'letsencrypt' } } }),
      resource(CERT, 'ClusterIssuer', 'letsencrypt'),
      resource('v1', 'Secret', 'site-tls', { namespace: 'web' }),
    ], ['Certificate/site -signed by-> ClusterIssuer/letsencrypt', 'Certificate/site -stored in-> Secret/site-tls']],
    ['Certificate defaults to an Issuer in its own namespace', [
      resource(CERT, 'Certificate', 'local', { namespace: 'web', spec: { issuerRef: { name: 'ca' } } }),
      resource(CERT, 'Issuer', 'ca', { namespace: 'web' }),
      resource(CERT, 'ClusterIssuer', 'ca'),
    ], ['Certificate/local -signed by-> Issuer/ca']],
    ['ScaledObject scales its target, Deployment by default', [
      resource('keda.sh/v1alpha1', 'ScaledObject', 'so', { namespace: 'web', spec: { scaleTargetRef: { name: 'web' } } }),
      resource('apps/v1', 'Deployment', 'web', { namespace: 'web', spec: {
        selector: { matchLabels: { app: 'web' } },
        template: { metadata: { labels: { app: 'web' } }, spec: { containers: [{ name: 'c', image: 'nginx' }] } },
      } }),
    ], ['ScaledObject/so -scales-> Deployment/web']],
    ['ExternalSecret reads from its SecretStore or ClusterSecretStore', [
      resource('external-secrets.io/v1', 'ExternalSecret', 'es', { namespace: 'web', spec: { secretStoreRef: { name: 'vault', kind: 'ClusterSecretStore' } } }),
      resource('external-secrets.io/v1', 'ExternalSecret', 'es2', { namespace: 'web', spec: { secretStoreRef: { name: 'local' } } }),
      resource('external-secrets.io/v1', 'ClusterSecretStore', 'vault'),
      resource('external-secrets.io/v1', 'SecretStore', 'local', { namespace: 'web' }),
    ], ['ExternalSecret/es -reads from-> ClusterSecretStore/vault', 'ExternalSecret/es2 -reads from-> SecretStore/local']],
  ])('%s', (_name, docs, expected) => {
    expect(links(analyze(docs))).toEqual([...expected].sort())
  })
})

describe('platform kinds that name targets not in the project', () => {
  it('adds no unresolved node, warning, or link', () => {
    const result = analyze([
      resource(FLEET, 'GitRepo', 'web', { namespace: 'fleet-default', spec: { targets: [{ clusterName: 'missing' }] } }),
      resource(ARGO, 'Application', 'web', { namespace: 'argocd', spec: { project: 'missing', destination: { server: 'https://kubernetes.default.svc', namespace: 'missing' } } }),
      resource(CAPI, 'Cluster', 'demo', { namespace: 'default', spec: { infrastructureRef: { apiGroup: 'infrastructure.cluster.x-k8s.io', kind: 'DockerCluster', name: 'missing' } } }),
      resource(FLUX_KUSTOMIZE, 'Kustomization', 'apps', { namespace: 'flux-system', spec: { sourceRef: { kind: 'GitRepository', name: 'missing' } } }),
      resource(ISTIO, 'VirtualService', 'web', { namespace: 'shop', spec: { gateways: ['missing'], http: [{ route: [{ destination: { host: 'missing' } }] }] } }),
      resource(MONITOR, 'ServiceMonitor', 'web', { namespace: 'web', spec: { selector: { matchLabels: { app: 'missing' } } } }),
      resource(CERT, 'Certificate', 'site', { namespace: 'web', spec: { issuerRef: { name: 'missing' } } }),
      resource('keda.sh/v1alpha1', 'ScaledObject', 'so', { namespace: 'web', spec: { scaleTargetRef: { name: 'missing' } } }),
      resource('external-secrets.io/v1', 'ExternalSecret', 'es', { namespace: 'web', spec: { secretStoreRef: { name: 'missing' } } }),
    ])

    expectNoMissingTargetNoise(result)
    expect(links(result)).toEqual([])
  })

  it('does not throw on values of the wrong type', () => {
    const docs = [
      resource(FLEET, 'GitRepo', 'a', { namespace: 'x', spec: { targets: ['x', 3, null, { clusterName: 7, clusterSelector: 'x', clusterGroup: null }] } }),
      resource(FLEET, 'Cluster', 'b', { namespace: 'x', spec: { kubeConfigSecret: 5 } }),
      resource(FLEET, 'ClusterGroup', 'c', { namespace: 'x', spec: { selector: 3 } }),
      resource(ARGO, 'Application', 'd', { namespace: 'x', spec: { project: 9, destination: 'x' } }),
      resource(ARGO, 'Application', 'e', { namespace: 'x', spec: { destination: { server: 5, namespace: null } } }),
      resource(ARGO, 'ApplicationSet', 'f', { namespace: 'x', spec: { template: 'x' } }),
      resource(CAPI, 'Cluster', 'g', { namespace: 'x', spec: { controlPlaneRef: 'x', infrastructureRef: null, topology: { class: 4 } } }),
      resource(CAPI, 'MachineDeployment', 'h', { namespace: 'x', spec: { clusterName: 3, template: null } }),
      resource(CONTROL_PLANE, 'KubeadmControlPlane', 'i', { namespace: 'x', spec: { machineTemplate: 'x' } }),
      resource(FLUX_KUSTOMIZE, 'Kustomization', 'j', { namespace: 'x', spec: { sourceRef: 'x', dependsOn: 'x', targetNamespace: 3 } }),
      resource(FLUX_HELM, 'HelmRelease', 'k', { namespace: 'x', spec: { chart: 'x', chartRef: 5, dependsOn: [null], valuesFrom: [{ kind: 3, name: null }] } }),
      resource(FLUX_SOURCE, 'GitRepository', 'l', { namespace: 'x', spec: { secretRef: 'x' } }),
      resource(MONITOR, 'ServiceMonitor', 'm', { namespace: 'x', spec: { selector: 3, namespaceSelector: 'x', endpoints: 'x' } }),
      resource(MONITOR, 'PodMonitor', 'n', { namespace: 'x', spec: { selector: { matchExpressions: 'x' } } }),
      resource(MONITOR, 'Prometheus', 'o', { namespace: 'x', spec: { serviceMonitorSelector: 'x', alerting: { alertmanagers: [null, 'x', { name: 3 }] } } }),
      resource(ISTIO, 'VirtualService', 'p', { namespace: 'x', spec: { gateways: [3, null], http: 'x', tcp: [null, { route: 'x' }], tls: [{ route: [{ destination: 'x' }] }] } }),
      resource(ISTIO, 'DestinationRule', 'q', { namespace: 'x', spec: { host: 5 } }),
      resource(CERT, 'Certificate', 'r', { namespace: 'x', spec: { issuerRef: 'x', secretName: 3 } }),
      resource('keda.sh/v1alpha1', 'ScaledObject', 's', { namespace: 'x', spec: { scaleTargetRef: null } }),
      resource('external-secrets.io/v1', 'ExternalSecret', 't', { namespace: 'x', spec: { secretStoreRef: 5 } }),
    ]

    expect(() => analyze(docs)).not.toThrow()
    expect(links(analyze(docs))).toEqual([])
  })
})

describe('strict selectors', () => {
  it('links no Cluster when a Fleet clusterSelector uses an invalid operator', () => {
    const docs = [
      resource(FLEET, 'GitRepo', 'web', { namespace: 'fleet-default', spec: { repo: 'https://example.com/r.git', targets: [
        { clusterSelector: { matchExpressions: [{ key: 'env', operator: 'in', values: ['prod'] }] } },
      ] } }),
      resource(FLEET, 'Cluster', 'prod', { namespace: 'fleet-default', labels: { env: 'prod' } }),
    ]

    expect(links(analyze(docs))).toEqual([])
  })

  it('links the matching Cluster when a Fleet clusterSelector uses In', () => {
    const docs = [
      resource(FLEET, 'GitRepo', 'web', { namespace: 'fleet-default', spec: { repo: 'https://example.com/r.git', targets: [
        { clusterSelector: { matchExpressions: [{ key: 'env', operator: 'In', values: ['prod'] }] } },
      ] } }),
      resource(FLEET, 'Cluster', 'prod', { namespace: 'fleet-default', labels: { env: 'prod' } }),
    ]

    expect(links(analyze(docs))).toEqual(['GitRepo/web -deploys to-> Cluster/prod'])
  })

  it('links no Service when a ServiceMonitor matchLabels value is a boolean', () => {
    const docs = [
      resource(MONITOR, 'ServiceMonitor', 'web-monitor', { namespace: 'shop', spec: { selector: { matchLabels: { enabled: true } } } }),
      resource('v1', 'Service', 'api', { namespace: 'shop', labels: { enabled: 'true' } }),
    ]

    expect(links(analyze(docs))).toEqual([])
  })

  it('links the Service when a ServiceMonitor matchLabels value is a string', () => {
    const docs = [
      resource(MONITOR, 'ServiceMonitor', 'web-monitor', { namespace: 'shop', spec: { selector: { matchLabels: { enabled: 'true' } } } }),
      resource('v1', 'Service', 'api', { namespace: 'shop', labels: { enabled: 'true' } }),
    ]

    expect(links(analyze(docs))).toEqual(['ServiceMonitor/web-monitor -monitors-> Service/api'])
  })

  it('collects nothing when a Prometheus namespace selector is invalid, not even in its own namespace', () => {
    const docs = [
      resource(MONITOR, 'Prometheus', 'main', { namespace: 'monitoring', spec: {
        serviceMonitorSelector: { matchLabels: { team: 'web' } },
        serviceMonitorNamespaceSelector: { matchLabels: { monitored: true } },
      } }),
      resource(MONITOR, 'ServiceMonitor', 'web', { namespace: 'monitoring', labels: { team: 'web' } }),
    ]

    expect(links(analyze(docs))).toEqual([])
  })

  it('does not treat a NetworkPolicy with a boolean matchLabels as selecting all Pods', () => {
    const docs = [
      resource('v1', 'Namespace', 'shop'),
      resource('networking.k8s.io/v1', 'NetworkPolicy', 'deny', { namespace: 'shop', spec: { podSelector: { matchLabels: { x: true } } } }),
    ]

    expect(links(analyze(docs))).toEqual([])
  })

  it('rejects an invalid selector as a whole, not partly', () => {
    expect(selectorFrom(undefined)).toBeUndefined()
    expect(selectorFrom({ matchLabels: { a: 'b', c: 1 } })).toBeUndefined()
    expect(selectorFrom({ matchLabels: [] })).toBeUndefined()
    expect(selectorFrom({ matchExpressions: 'x' })).toBeUndefined()
    expect(selectorFrom({ matchExpressions: [{ key: 'a', operator: 'Exists' }, { key: 'b', operator: 'Nope' }] })).toBeUndefined()
    expect(selectorFrom({ matchExpressions: [{ key: 'a', operator: 'In', values: [] }] })).toBeUndefined()
    expect(selectorFrom({ matchExpressions: [{ key: 'a', operator: 'Exists', values: ['x'] }] })).toBeUndefined()
    expect(selectorFrom({ matchLabels: { app: 'web' } })).toEqual({ matchLabels: { app: 'web' }, matchExpressions: [] })
  })
})

describe('platform kinds without a namespace', () => {
  function analyzeWithoutNamespaces(docs: Doc[]) {
    return analyzeManifest(docs.map((doc) => stringify(doc)).join('---\n'))
  }

  it('links every platform reference when the manifests declare no namespace', () => {
    const result = analyzeWithoutNamespaces([
      resource('monitoring.coreos.com/v1', 'ServiceMonitor', 'mon', { spec: { selector: { matchLabels: { app: 'web' } }, endpoints: [] } }),
      resource('v1', 'Service', 'web', { labels: { app: 'web' } }),
      resource(CERT, 'Certificate', 'cert', { spec: { secretName: 'tls' } }),
      resource('v1', 'Secret', 'tls'),
      resource('keda.sh/v1alpha1', 'ScaledObject', 'scaler', { spec: { scaleTargetRef: { kind: 'Deployment', name: 'app' } } }),
      resource('apps/v1', 'Deployment', 'app', { spec: { selector: { matchLabels: { app: 'app' } }, template: {
        metadata: { labels: { app: 'app' } }, spec: { containers: [{ name: 'c', image: 'i' }] } } } }),
      resource(ISTIO, 'VirtualService', 'vs', { spec: { http: [{ route: [{ destination: { host: 'web' } }] }] } }),
      resource(FLUX_SOURCE, 'GitRepository', 'repo', { spec: { secretRef: { name: 'creds' } } }),
      resource('v1', 'Secret', 'creds'),
      resource(FLEET, 'Cluster', 'prod', { spec: { kubeConfigSecret: 'kc' } }),
      resource('v1', 'Secret', 'kc'),
    ])

    expect(links(result)).toEqual([
      'Certificate/cert -stored in-> Secret/tls',
      'GitRepository/repo -signs in with-> Secret/creds',
      'ScaledObject/scaler -scales-> Deployment/app',
      'ServiceMonitor/mon -monitors-> Service/web',
      'VirtualService/vs -routes to-> Service/web',
      'Cluster/prod -signs in with-> Secret/kc',
    ].sort())
  })
})

describe('Argo CD project links', () => {
  it('links an Application to the only AppProject of that name, outside its namespace', () => {
    const docs = [
      resource(ARGO, 'Application', 'app', { namespace: 'team-a', spec: { project: 'web', destination: { server: 'https://other' } } }),
      resource(ARGO, 'AppProject', 'web', { namespace: 'argocd' }),
    ]

    expect(links(analyze(docs))).toEqual(['Application/app -belongs to-> AppProject/web'])
  })

  it('draws no project link when two AppProjects share the name outside the Application namespace', () => {
    const docs = [
      resource(ARGO, 'Application', 'app', { namespace: 'team-a', spec: { project: 'web', destination: { server: 'https://other' } } }),
      resource(ARGO, 'AppProject', 'web', { namespace: 'ns-a' }),
      resource(ARGO, 'AppProject', 'web', { namespace: 'ns-b' }),
    ]

    expect(links(analyze(docs))).toEqual([])
  })
})
