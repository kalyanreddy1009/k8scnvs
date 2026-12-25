// SPDX-License-Identifier: AGPL-3.0-only
export type ResourceCategory =
  | 'workload'
  | 'network'
  | 'storage'
  | 'configuration'
  | 'security'
  | 'infrastructure'
  | 'unknown'

export type Provenance = 'declared' | 'expected' | 'observed' | 'simulated'
export type RelationshipType = 'explicit' | 'selector' | 'inferred' | 'observed' | 'unresolved'

export interface SourceLocation {
  file: string
  document: number
  line: number
  column: number
  item?: number
  path?: string
}

export interface NormalizedResource {
  id: string
  apiVersion: string
  kind: string
  name: string
  namespace: string
  scope: ResourceScope
  labels: Record<string, string>
  annotations: Record<string, string>
  spec: Record<string, unknown>
  raw: Record<string, unknown>
  source: SourceLocation
  provenance: 'declared'
  nameIsPlaceholder?: boolean
  stale?: boolean
}

export interface LabelSelectorRequirement {
  key: string
  operator: 'In' | 'NotIn' | 'Exists' | 'DoesNotExist'
  values?: unknown
}

export interface LabelSelector {
  matchLabels?: Record<string, string>
  matchExpressions?: LabelSelectorRequirement[]
}

export interface ContainerPortSummary {
  containerPort: number
  name?: string
  protocol?: string
}

export interface ContainerSummary {
  name: string
  image: string
  ports: ContainerPortSummary[]
}

export interface ObservedMetadata {
  uid: string
  resourceVersion: string
  generation: number
  observedAt: string
  context: string
}

export interface ResourceNode {
  id: string
  resourceId?: string
  kind: string
  name: string
  namespace: string
  scope: ResourceScope
  category: ResourceCategory
  provenance: Provenance
  observed?: ObservedMetadata
  source?: SourceLocation
  labels: Record<string, string>
  replicas?: number
  containers: ContainerSummary[]
  raw?: Record<string, unknown>
  synthetic: boolean
  nameIsPlaceholder?: boolean
  stale?: boolean
  memberCount?: number
  members?: ResourceNode[]
  /** Set when this stands in for a resource that others name but the project does not contain. */
  missing?: { kind: string; name: string }
}

export interface ResourceRelationship {
  id: string
  source: string
  target: string
  type: RelationshipType
  label: string
  matchedLabels?: Record<string, string>
  explanation: string
  stale?: boolean
}

export interface Diagnostic {
  id: string
  severity: 'error' | 'warning' | 'info'
  message: string
  document?: number
  path?: string
  file?: string
  line?: number
  column?: number
  resourceId?: string
}

export interface ResourceGraph {
  nodes: ResourceNode[]
  edges: ResourceRelationship[]
  diagnostics: Diagnostic[]
}

export interface ManifestSource {
  fileName: string
  source: string
}

export interface DocumentAnalysis {
  file?: string
  document: number
  valid: boolean
  stale: boolean
  resourceIds: string[]
  diagnostics: Diagnostic[]
}

export interface AnalysisResult {
  valid: boolean
  resources: NormalizedResource[]
  graph: ResourceGraph
  diagnostics: Diagnostic[]
  documents: DocumentAnalysis[]
}

export type ResourceScope = 'namespaced' | 'cluster' | 'unknown'

const CLUSTER_SCOPED_RESOURCES = new Set([
  '/Namespace',
  '/Node',
  '/PersistentVolume',
  'storage.k8s.io/StorageClass',
  'storage.k8s.io/VolumeAttachment',
  'storage.k8s.io/CSIDriver',
  'storage.k8s.io/CSINode',
  'rbac.authorization.k8s.io/ClusterRole',
  'rbac.authorization.k8s.io/ClusterRoleBinding',
  'apiextensions.k8s.io/CustomResourceDefinition',
  'scheduling.k8s.io/PriorityClass',
  'node.k8s.io/RuntimeClass',
  'networking.k8s.io/IngressClass',
  'gateway.networking.k8s.io/GatewayClass',
  'apiregistration.k8s.io/APIService',
  'admissionregistration.k8s.io/MutatingWebhookConfiguration',
  'admissionregistration.k8s.io/ValidatingWebhookConfiguration',
  'admissionregistration.k8s.io/MutatingAdmissionPolicy',
  'admissionregistration.k8s.io/ValidatingAdmissionPolicy',
  'admissionregistration.k8s.io/MutatingAdmissionPolicyBinding',
  'admissionregistration.k8s.io/ValidatingAdmissionPolicyBinding',
  'certificates.k8s.io/CertificateSigningRequest',
  'policy/PodSecurityPolicy',
])

const KNOWN_NAMESPACED_RESOURCES = new Set([
  '/Pod',
  '/Service',
  '/ConfigMap',
  '/Secret',
  '/PersistentVolumeClaim',
  '/ServiceAccount',
  '/Role',
  '/RoleBinding',
  '/ResourceQuota',
  '/LimitRange',
  '/Endpoints',
  '/Endpoints',
  'apps/Deployment',
  'apps/ReplicaSet',
  'apps/StatefulSet',
  'apps/DaemonSet',
  'apps/ControllerRevision',
  'batch/Job',
  'batch/CronJob',
  'networking.k8s.io/Ingress',
  'networking.k8s.io/NetworkPolicy',
  'discovery.k8s.io/EndpointSlice',
  'gateway.networking.k8s.io/Gateway',
  'gateway.networking.k8s.io/HTTPRoute',
  'gateway.networking.k8s.io/GRPCRoute',
  'gateway.networking.k8s.io/TCPRoute',
  'gateway.networking.k8s.io/TLSRoute',
  'gateway.networking.k8s.io/UDPRoute',
  'gateway.networking.k8s.io/ReferenceGrant',
  'autoscaling/HorizontalPodAutoscaler',
  'policy/PodDisruptionBudget',
  'rbac.authorization.k8s.io/Role',
  'rbac.authorization.k8s.io/RoleBinding',
  'serving.knative.dev/Service',
])

export function resourceScope(apiVersion: string, kind: string): ResourceScope {
  const key = `${apiGroup(apiVersion)}/${kind}`
  if (CLUSTER_SCOPED_RESOURCES.has(key)) return 'cluster'
  if (KNOWN_NAMESPACED_RESOURCES.has(key)) return 'namespaced'
  return 'unknown'
}

const KIND_CATEGORIES: Record<string, ResourceCategory> = {
  Pod: 'workload',
  Deployment: 'workload',
  ReplicaSet: 'workload',
  ReplicationController: 'workload',
  StatefulSet: 'workload',
  DaemonSet: 'workload',
  Job: 'workload',
  CronJob: 'workload',
  Service: 'network',
  Endpoints: 'network',
  EndpointSlice: 'network',
  Ingress: 'network',
  IngressClass: 'network',
  NetworkPolicy: 'network',
  Gateway: 'network',
  HTTPRoute: 'network',
  PersistentVolume: 'storage',
  PersistentVolumeClaim: 'storage',
  StorageClass: 'storage',
  VolumeAttachment: 'storage',
  CSIDriver: 'storage',
  CSINode: 'storage',
  ConfigMap: 'configuration',
  Secret: 'configuration',
  LimitRange: 'configuration',
  ResourceQuota: 'configuration',
  HorizontalPodAutoscaler: 'configuration',
  PodDisruptionBudget: 'configuration',
  ServiceAccount: 'security',
  Role: 'security',
  RoleBinding: 'security',
  ClusterRole: 'security',
  ClusterRoleBinding: 'security',
  PodSecurityPolicy: 'security',
  Namespace: 'infrastructure',
  Node: 'infrastructure',
  CustomResourceDefinition: 'infrastructure',
  PriorityClass: 'infrastructure',
  RuntimeClass: 'infrastructure',
  APIService: 'infrastructure',
}


export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function stringRecord(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {}

  const result = Object.create(null) as Record<string, string>
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'string') result[key] = entry
  }
  return result
}

export function apiGroup(apiVersion: string): string {
  return apiVersion.includes('/') ? apiVersion.split('/')[0]! : ''
}

export function isCoreService(resource: Pick<NormalizedResource, 'apiVersion' | 'kind'>): boolean {
  return apiGroup(resource.apiVersion) === '' && resource.kind === 'Service'
}

const SELECTOR_WORKLOAD_KINDS = new Set(['Deployment', 'ReplicaSet', 'StatefulSet', 'DaemonSet'])

export function isSelectorWorkload(resource: Pick<NormalizedResource, 'apiVersion' | 'kind'>): boolean {
  return apiGroup(resource.apiVersion) === 'apps' && SELECTOR_WORKLOAD_KINDS.has(resource.kind)
}

export function resourceId(apiVersion: string, kind: string, namespace: string, name: string): string {
  return `${apiGroup(apiVersion)}/${kind}/${namespace || '<cluster>'}/${name}`
}

export function displayName(resource: Pick<NormalizedResource, 'namespace' | 'name'>): string {
  return resource.namespace ? `${resource.namespace}/${resource.name}` : resource.name
}

export function hasErrors(diagnostics: Diagnostic[]): boolean {
  return diagnostics.some((diagnostic) => diagnostic.severity === 'error')
}

export function categoryForKind(kind: string): ResourceCategory {
  return KIND_CATEGORIES[kind] ?? 'unknown'
}

export function summarizeContainers(spec: Record<string, unknown>): ContainerSummary[] {
  if (!Array.isArray(spec.containers)) return []

  const containers: ContainerSummary[] = []
  for (const container of spec.containers) {
    if (!isRecord(container)) continue

    const ports: ContainerPortSummary[] = []
    if (Array.isArray(container.ports)) {
      for (const port of container.ports) {
        if (!isRecord(port) || typeof port.containerPort !== 'number' || !Number.isFinite(port.containerPort)) {
          continue
        }
        ports.push({
          containerPort: port.containerPort,
          ...(typeof port.name === 'string' ? { name: port.name } : {}),
          ...(typeof port.protocol === 'string' ? { protocol: port.protocol } : {}),
        })
      }
    }

    containers.push({
      name: typeof container.name === 'string' ? container.name : '',
      image: typeof container.image === 'string' ? container.image : '',
      ports,
    })
  }
  return containers
}

export function deploymentTemplate(resource: NormalizedResource): {
  labels: Record<string, string>
  containers: ContainerSummary[]
} {
  const template = isRecord(resource.spec.template) ? resource.spec.template : {}
  const metadata = isRecord(template.metadata) ? template.metadata : {}
  const podSpec = isRecord(template.spec) ? template.spec : {}
  return {
    labels: stringRecord(metadata.labels),
    containers: summarizeContainers(podSpec),
  }
}
