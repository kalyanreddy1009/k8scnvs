import { isNode, isScalar, isSeq, LineCounter, parseAllDocuments, parseDocument } from 'yaml'
import type { Document } from 'yaml'

export type ResourceCategory =
  | 'workload'
  | 'network'
  | 'storage'
  | 'configuration'
  | 'security'
  | 'infrastructure'
  | 'unknown'

export type Provenance = 'declared' | 'expected' | 'observed'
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

export interface ResourceNode {
  id: string
  resourceId?: string
  kind: string
  name: string
  namespace: string
  scope: ResourceScope
  category: ResourceCategory
  provenance: Provenance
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

export interface DocumentAnalysis {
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

const MAX_MANIFEST_BYTES = 1024 * 1024
const MAX_DOCUMENTS = 200
// shortcut: cap expected Pod expansion per Deployment; replace with grouped rendering for larger topologies.
const MAX_EXPECTED_PODS = 100
const POD_GROUP_THRESHOLD = 10
const MAX_TOTAL_EXPECTED_NODES = 500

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

function resourceScope(apiVersion: string, kind: string): ResourceScope {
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringRecord(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {}

  const result = Object.create(null) as Record<string, string>
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'string') result[key] = entry
  }
  return result
}

function validatedStringRecord(
  value: unknown,
  path: string,
  resource: NormalizedResource,
  document: Document,
  diagnostics: Diagnostic[],
): Record<string, string> {
  const result = Object.create(null) as Record<string, string>
  if (value === undefined || value === null) return result
  if (!isRecord(value)) {
    diagnostics.push({
      id: `string-map-${resource.source.document}-${resource.source.item ?? 'doc'}-${path}`,
      severity: 'error',
      message: `${resource.kind} "${displayName(resource)}" ${path} must be a mapping of string values.`,
      ...resource.source,
      path,
      resourceId: resource.id,
    })
    return result
  }

  for (const [key, entry] of Object.entries(value)) {
    const entryPath = `${path}.${key}`
    if (typeof entry !== 'string') {
      diagnostics.push({
        id: `string-value-${resource.source.document}-${resource.source.item ?? 'doc'}-${entryPath}`,
        severity: 'error',
        message: `${resource.kind} "${displayName(resource)}" ${entryPath} must be a string; received ${Array.isArray(entry) ? 'an array' : typeof entry}.`,
        ...resource.source,
        path: entryPath,
        resourceId: resource.id,
      })
      continue
    }
    result[key] = entry

    if (['yes', 'no', 'on', 'off'].includes(entry.toLowerCase())) {
      const prefix = resource.source.item !== undefined ? ['items', resource.source.item] : []
      const node = document.getIn([...prefix, ...path.split('.'), key], true)
      if (isScalar(node) && node.type === 'PLAIN') {
        diagnostics.push({
          id: `yaml-11-value-${resource.source.document}-${resource.source.item ?? 'doc'}-${entryPath}`,
          severity: 'warning',
          message: `${entryPath} uses unquoted "${entry}"; YAML 1.1 parsers may read it as a boolean while YAML 1.2 keeps it as a string. Quote it for interoperability.`,
          ...resource.source,
          path: entryPath,
          resourceId: resource.id,
        })
      }
    }
  }
  return result
}

function apiGroup(apiVersion: string): string {
  return apiVersion.includes('/') ? apiVersion.split('/')[0]! : ''
}

function isCoreService(resource: Pick<NormalizedResource, 'apiVersion' | 'kind'>): boolean {
  return apiGroup(resource.apiVersion) === '' && resource.kind === 'Service'
}

const SELECTOR_WORKLOAD_KINDS = new Set(['Deployment', 'ReplicaSet', 'StatefulSet', 'DaemonSet'])

function isSelectorWorkload(resource: Pick<NormalizedResource, 'apiVersion' | 'kind'>): boolean {
  return apiGroup(resource.apiVersion) === 'apps' && SELECTOR_WORKLOAD_KINDS.has(resource.kind)
}

function resourceId(apiVersion: string, kind: string, namespace: string, name: string): string {
  return `${apiVersion}/${kind}/${namespace || '<cluster>'}/${name}`
}

function displayName(resource: Pick<NormalizedResource, 'namespace' | 'name'>): string {
  return resource.namespace ? `${resource.namespace}/${resource.name}` : resource.name
}

function hasErrors(diagnostics: Diagnostic[]): boolean {
  return diagnostics.some((diagnostic) => diagnostic.severity === 'error')
}

function locationAt(
  file: string,
  document: number,
  offset: number,
  lineCounter: LineCounter,
): SourceLocation {
  const position = lineCounter.linePos(offset)
  return { file, document, line: position.line, column: position.col }
}

function documentLocation(
  file: string,
  documentIndex: number,
  document: { contents?: { range?: [number, number, number] | null } | null },
  lineCounter: LineCounter,
): SourceLocation {
  return locationAt(file, documentIndex, document.contents?.range?.[0] ?? 0, lineCounter)
}

function categoryForKind(kind: string): ResourceCategory {
  return KIND_CATEGORIES[kind] ?? 'unknown'
}

interface ResourceCandidate {
  value: unknown
  location: SourceLocation
}

function resourceCandidates(
  value: Record<string, unknown>,
  document: Document,
  documentIndex: number,
  fileName: string,
  lineCounter: LineCounter,
  diagnostics: Diagnostic[],
): ResourceCandidate[] {
  const location = documentLocation(fileName, documentIndex, document, lineCounter)
  if (typeof value.kind !== 'string' || !(value.kind === 'List' || value.kind.endsWith('List'))) {
    return [{ value, location }]
  }
  if (!Array.isArray(value.items)) {
    diagnostics.push({
      id: `list-items-${documentIndex}`,
      severity: 'error',
      message: `${value.kind} in document ${documentIndex + 1} requires an items array.`,
      ...location,
    })
    return []
  }

  const itemsNode = document.get('items', true)
  return value.items.map((item, itemIndex) => {
    const itemNode = isSeq(itemsNode) ? itemsNode.items[itemIndex] : undefined
    const offset = isNode(itemNode) ? itemNode.range?.[0] : undefined
    return {
      value: item,
      location: {
        ...locationAt(fileName, documentIndex, offset ?? document.contents?.range?.[0] ?? 0, lineCounter),
        item: itemIndex,
        path: `items[${itemIndex}]`,
      },
    }
  })
}

export function parseManifest(
  source: string,
  fileName = 'manifest.yaml',
): { valid: boolean; resources: NormalizedResource[]; diagnostics: Diagnostic[]; documentCount: number } {
  const diagnostics: Diagnostic[] = []
  const resources: NormalizedResource[] = []

  if (new TextEncoder().encode(source).byteLength > MAX_MANIFEST_BYTES) {
    diagnostics.push({
      id: 'manifest-size-limit',
      severity: 'error',
      message: 'Manifest input exceeds the 1 MiB size limit.',
      file: fileName,
      line: 1,
      column: 1,
    })
    return { valid: false, resources, diagnostics, documentCount: 0 }
  }

  const lineCounter = new LineCounter()
  let documents: ReturnType<typeof parseAllDocuments>
  try {
    documents = parseAllDocuments(source, {
      version: '1.2',
      merge: true,
      lineCounter,
      prettyErrors: false,
    })
  } catch (error) {
    diagnostics.push({
      id: 'manifest-parse-failure',
      severity: 'error',
      message: `Unable to parse manifest: ${safeParserMessage(error instanceof Error ? error.message : String(error), source)}`,
      file: fileName,
      line: 1,
      column: 1,
    })
    return { valid: false, resources, diagnostics, documentCount: 0 }
  }

  if (documents.length > MAX_DOCUMENTS) {
    diagnostics.push({
      id: 'manifest-document-limit',
      severity: 'error',
      message: `Manifest contains ${documents.length} documents; the limit is ${MAX_DOCUMENTS}.`,
      file: fileName,
      line: 1,
      column: 1,
    })
    return { valid: false, resources, diagnostics, documentCount: 0 }
  }

  const resourcesById = new Map<string, NormalizedResource>()

  documents.forEach((document, documentIndex) => {
    const location = documentLocation(fileName, documentIndex, document, lineCounter)

    document.errors.forEach((error, errorIndex) => {
      const position = error.linePos?.[0] ?? lineCounter.linePos(error.pos[0])
      diagnostics.push({
        id: `yaml-error-${documentIndex}-${errorIndex}`,
        severity: 'error',
        message: `YAML syntax error in document ${documentIndex + 1}: ${safeParserMessage(error.message, source)}`,
        document: documentIndex,
        file: fileName,
        line: position.line,
        column: position.col,
      })
    })

    document.warnings.forEach((warning, warningIndex) => {
      const position = warning.linePos?.[0] ?? lineCounter.linePos(warning.pos[0])
      diagnostics.push({
        id: `yaml-warning-${documentIndex}-${warningIndex}`,
        severity: 'warning',
        message: `YAML warning in document ${documentIndex + 1}: ${safeParserMessage(warning.message, source)}`,
        document: documentIndex,
        file: fileName,
        line: position.line,
        column: position.col,
      })
    })

    if (document.errors.length > 0 || document.contents == null) return

    let value: unknown
    try {
      value = document.toJS({ maxAliasCount: 100 })
    } catch (error) {
      diagnostics.push({
        id: `yaml-value-error-${documentIndex}`,
        severity: 'error',
        message: `Unable to resolve YAML document ${documentIndex + 1}: ${safeParserMessage(error instanceof Error ? error.message : String(error), source)}`,
        ...location,
      })
      return
    }

    if (value == null) return
    if (!isRecord(value)) {
      diagnostics.push({
        id: `resource-mapping-${documentIndex}`,
        severity: 'error',
        message: `Document ${documentIndex + 1} must contain a Kubernetes resource mapping.`,
        ...location,
      })
      return
    }

    const candidates = resourceCandidates(value, document, documentIndex, fileName, lineCounter, diagnostics)
    for (const candidate of candidates) {
      const value = candidate.value
      const location = candidate.location
      if (!isRecord(value)) {
        diagnostics.push({
          id: `resource-item-mapping-${documentIndex}-${location.item ?? 0}`,
          severity: 'error',
          message: `Document ${documentIndex + 1}${location.item !== undefined ? ` item ${location.item + 1}` : ''} must contain a Kubernetes resource mapping.`,
          ...location,
        })
        continue
      }

      const diagnosticCount = diagnostics.length
      if (typeof value.apiVersion !== 'string' || value.apiVersion.trim() === '') {
      diagnostics.push({
        id: `resource-apiVersion-${documentIndex}`,
        severity: 'error',
        message: `Document ${documentIndex + 1} requires a non-empty string apiVersion.`,
        ...location,
      })
    }
    if (typeof value.kind !== 'string' || value.kind.trim() === '') {
      diagnostics.push({
        id: `resource-kind-${documentIndex}`,
        severity: 'error',
        message: `Document ${documentIndex + 1} requires a non-empty string kind.`,
        ...location,
      })
    }
    const hasName = isRecord(value.metadata) && typeof value.metadata.name === 'string' && value.metadata.name.trim() !== ''
    const hasGenerateName = isRecord(value.metadata) && typeof value.metadata.generateName === 'string' && value.metadata.generateName.trim() !== ''
    if (!hasName && !hasGenerateName) {
      diagnostics.push({
        id: `resource-name-${documentIndex}`,
        severity: 'error',
        message: `Document ${documentIndex + 1} requires metadata.name or metadata.generateName as a non-empty string.`,
        ...location,
      })
    }
    if (
      isRecord(value.metadata) &&
      value.metadata.namespace !== undefined &&
      typeof value.metadata.namespace !== 'string'
    ) {
      diagnostics.push({
        id: `resource-namespace-${documentIndex}`,
        severity: 'error',
        message: `Document ${documentIndex + 1} metadata.namespace must be a string when provided.`,
        ...location,
      })
    }
      if (diagnostics.length !== diagnosticCount) continue

    const apiVersion = value.apiVersion as string
    const kind = value.kind as string
    const metadata = value.metadata as Record<string, unknown>
    const nameIsPlaceholder = !hasName
    const name = nameIsPlaceholder ? `${metadata.generateName as string}<placeholder>` : metadata.name as string
    const scope = resourceScope(apiVersion, kind)
    const namespace = scope === 'cluster'
      ? ''
      : scope === 'unknown'
        ? typeof metadata.namespace === 'string' ? metadata.namespace : ''
        : typeof metadata.namespace === 'string' && metadata.namespace !== ''
          ? metadata.namespace
          : 'default'
    const baseId = resourceId(apiVersion, kind, namespace, name)
    const id = nameIsPlaceholder ? `${baseId}#${location.document}/${location.item ?? 0}` : baseId
    const spec = isRecord(value.spec) ? value.spec : {}

    const resource: NormalizedResource = {
      id,
      apiVersion,
      kind,
      name,
      namespace,
      scope,
      labels: {},
      annotations: {},
      spec,
      raw: value,
      source: location,
      provenance: 'declared',
      ...(nameIsPlaceholder ? { nameIsPlaceholder: true } : {}),
    }

    resource.labels = validatedStringRecord(metadata.labels, 'metadata.labels', resource, document, diagnostics)
    resource.annotations = redactedAnnotations(
      validatedStringRecord(metadata.annotations, 'metadata.annotations', resource, document, diagnostics),
    )
    if (isCoreService(resource)) {
      validatedStringRecord(resource.spec.selector, 'spec.selector', resource, document, diagnostics)
    }
    validateWorkloadConfiguration(resource, document, diagnostics)

    if (value.spec !== undefined && !isRecord(value.spec)) {
      diagnostics.push({
        id: `resource-spec-${documentIndex}`,
        severity: 'error',
        message: `${kind} "${displayName(resource)}" spec must be a mapping when provided.`,
        ...location,
        resourceId: id,
      })
    }

    const existing = resourcesById.get(id)
    if (existing) {
      diagnostics.push({
        id: `duplicate-resource-${documentIndex}`,
        severity: 'error',
        message: `Duplicate ${kind} "${displayName(resource)}"; first declared in ${existing.source.file} at line ${existing.source.line}.`,
        ...location,
        resourceId: id,
      })
      continue
    }

    resourcesById.set(id, resource)
    resources.push(resource)
    }
  })

  return { valid: !hasErrors(diagnostics), resources, diagnostics, documentCount: documents.length }
}

function summarizeContainers(spec: Record<string, unknown>): ContainerSummary[] {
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

function deploymentTemplate(resource: NormalizedResource): {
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

export function matchesLabelSelector(
  selector: LabelSelector,
  labels: Record<string, string>,
): boolean {
  if (!matchesLabels(selector.matchLabels ?? {}, labels)) return false
  return (selector.matchExpressions ?? []).every((requirement) => {
    const exists = Object.hasOwn(labels, requirement.key)
    const value = labels[requirement.key]
    const values = Array.isArray(requirement.values) ? requirement.values : []
    switch (requirement.operator) {
      case 'In':
        return exists && values.includes(value)
      case 'NotIn':
        return !exists || !values.includes(value)
      case 'Exists':
        return exists
      case 'DoesNotExist':
        return !exists
      default:
        return false
    }
  })
}

function validateMatchExpressions(
  value: unknown,
  resource: NormalizedResource,
  diagnostics: Diagnostic[],
): { requirements: LabelSelectorRequirement[]; valid: boolean } {
  if (value === undefined || value === null) return { requirements: [], valid: true }
  if (!Array.isArray(value)) {
    diagnostics.push({
      id: `selector-expressions-${resource.id}`,
      severity: 'error',
      message: `${resource.kind} "${displayName(resource)}" spec.selector.matchExpressions must be an array.`,
      ...resource.source,
      path: 'spec.selector.matchExpressions',
      resourceId: resource.id,
    })
    return { requirements: [], valid: false }
  }

  const requirements: LabelSelectorRequirement[] = []
  let valid = true
  for (const [index, entry] of value.entries()) {
    const path = `spec.selector.matchExpressions[${index}]`
    if (!isRecord(entry) || typeof entry.key !== 'string' || entry.key.trim() === '') {
      diagnostics.push({
        id: `selector-expression-key-${resource.id}-${index}`,
        severity: 'error',
        message: `${resource.kind} "${displayName(resource)}" ${path}.key must be a non-empty string.`,
        ...resource.source,
        path: `${path}.key`,
        resourceId: resource.id,
      })
      valid = false
      continue
    }
    if (typeof entry.operator !== 'string' || !['In', 'NotIn', 'Exists', 'DoesNotExist'].includes(entry.operator)) {
      diagnostics.push({
        id: `selector-expression-operator-${resource.id}-${index}`,
        severity: 'error',
        message: `${resource.kind} "${displayName(resource)}" ${path}.operator must be In, NotIn, Exists, or DoesNotExist.`,
        ...resource.source,
        path: `${path}.operator`,
        resourceId: resource.id,
      })
      valid = false
      continue
    }

    const operator = entry.operator as LabelSelectorRequirement['operator']
    const values = entry.values
    if (['In', 'NotIn'].includes(operator)) {
      if (!Array.isArray(values) || values.length === 0 || values.some((entry) => typeof entry !== 'string')) {
        diagnostics.push({
          id: `selector-expression-values-${resource.id}-${index}`,
          severity: 'error',
          message: `${resource.kind} "${displayName(resource)}" ${path}.values must be a non-empty string array for ${operator}.`,
          ...resource.source,
          path: `${path}.values`,
          resourceId: resource.id,
        })
        valid = false
        continue
      }
    } else if (values !== undefined && (!Array.isArray(values) || values.length > 0)) {
      diagnostics.push({
        id: `selector-expression-values-${resource.id}-${index}`,
        severity: 'error',
        message: `${resource.kind} "${displayName(resource)}" ${path}.values must be omitted or empty for ${operator}.`,
        ...resource.source,
        path: `${path}.values`,
        resourceId: resource.id,
      })
      valid = false
      continue
    }
    requirements.push({ key: entry.key, operator, ...(values !== undefined ? { values } : {}) })
  }
  return { requirements, valid }
}

function validateWorkloadConfiguration(
  resource: NormalizedResource,
  document: Document,
  diagnostics: Diagnostic[],
): void {
  if (!isSelectorWorkload(resource)) return

  const template = isRecord(resource.spec.template) ? resource.spec.template : {}
  const templateMetadata = isRecord(template.metadata) ? template.metadata : {}
  const templateLabels = validatedStringRecord(
    templateMetadata.labels,
    'spec.template.metadata.labels',
    resource,
    document,
    diagnostics,
  )

  if (!isRecord(resource.spec.selector)) {
    diagnostics.push({
      id: `workload-selector-required-${resource.id}`,
      severity: 'error',
      message: `${resource.kind} "${displayName(resource)}" requires spec.selector with matchLabels and/or matchExpressions.`,
      ...resource.source,
      path: 'spec.selector',
      resourceId: resource.id,
    })
    return
  }

  const matchLabels = validatedStringRecord(
    resource.spec.selector.matchLabels,
    'spec.selector.matchLabels',
    resource,
    document,
    diagnostics,
  )
  const { requirements, valid } = validateMatchExpressions(resource.spec.selector.matchExpressions, resource, diagnostics)
  if (Object.keys(matchLabels).length === 0 && requirements.length === 0) {
    diagnostics.push({
      id: `workload-selector-empty-${resource.id}`,
      severity: 'error',
      message: `${resource.kind} "${displayName(resource)}" requires at least one selector requirement.`,
      ...resource.source,
      path: 'spec.selector',
      resourceId: resource.id,
    })
    return
  }
  if (!valid) return

  const selector = { matchLabels, matchExpressions: requirements }
  if (!matchesLabelSelector(selector, templateLabels)) {
    diagnostics.push({
      id: `workload-selector-mismatch-${resource.id}`,
      severity: 'error',
      message: `${resource.kind} "${displayName(resource)}" selector does not match its own template labels.`,
      ...resource.source,
      path: 'spec.selector',
      resourceId: resource.id,
    })
  }
}

function deploymentReplicas(resource: NormalizedResource, diagnostics: Diagnostic[]): number | undefined {
  const replicas = resource.spec.replicas
  if (replicas === null || replicas === undefined) return 1

  if (typeof replicas !== 'number' || !Number.isFinite(replicas) || !Number.isInteger(replicas) || replicas < 0) {
    diagnostics.push({
      id: `deployment-replicas-${resource.id}`,
      severity: 'error',
      message: `Deployment "${displayName(resource)}" spec.replicas must be a nonnegative finite integer.`,
      ...resource.source,
      resourceId: resource.id,
    })
    return undefined
  }
  return replicas
}

function relationship(
  source: string,
  target: string,
  type: RelationshipType,
  label: string,
  explanation: string,
  matchedLabels?: Record<string, string>,
): ResourceRelationship {
  return {
    id: `${source}=>${target}#${type}`,
    source,
    target,
    type,
    label,
    explanation,
    ...(matchedLabels ? { matchedLabels } : {}),
  }
}

function formatLabels(labels: Record<string, string>): string {
  const entries = Object.entries(labels)
  if (entries.length === 0) return '{}'
  return `{${entries
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}=${value}`)
    .join(', ')}}`
}

export function matchesLabels(
  selector: Record<string, string>,
  labels: Record<string, string>,
): boolean {
  return Object.entries(selector).every(
    ([key, value]) => Object.hasOwn(labels, key) && labels[key] === value,
  )
}

function validateServicePortDefinitions(service: NormalizedResource, diagnostics: Diagnostic[]): void {
  if (service.spec.ports === undefined || service.spec.ports === null) return
  if (!Array.isArray(service.spec.ports)) {
    diagnostics.push({
      id: `service-ports-${service.id}`,
      severity: 'error',
      message: `Service "${displayName(service)}" spec.ports must be an array.`,
      ...service.source,
      path: 'spec.ports',
      resourceId: service.id,
    })
    return
  }

  for (const [index, port] of service.spec.ports.entries()) {
    const path = `spec.ports[${index}]`
    if (!isRecord(port)) {
      diagnostics.push({
        id: `service-port-${service.id}-${index}`,
        severity: 'error',
        message: `Service "${displayName(service)}" ${path} must be a mapping.`,
        ...service.source,
        path,
        resourceId: service.id,
      })
      continue
    }
    if (typeof port.port !== 'number' || !Number.isInteger(port.port) || port.port < 1 || port.port > 65535) {
      diagnostics.push({
        id: `service-port-number-${service.id}-${index}`,
        severity: 'error',
        message: `Service "${displayName(service)}" ${path}.port must be an integer from 1 to 65535.`,
        ...service.source,
        path: `${path}.port`,
        resourceId: service.id,
      })
    }

    const targetPort = port.targetPort ?? port.port
    if (typeof targetPort === 'number') {
      if (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
        diagnostics.push({
          id: `service-target-port-number-${service.id}-${index}`,
          severity: 'error',
          message: `Service "${displayName(service)}" ${path}.targetPort must be an integer from 1 to 65535.`,
          ...service.source,
          path: `${path}.targetPort`,
          resourceId: service.id,
        })
      }
    } else if (typeof targetPort === 'string') {
      if (!/^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(targetPort) || targetPort.length > 63) {
        diagnostics.push({
          id: `service-target-port-name-${service.id}-${index}`,
          severity: 'error',
          message: `Service "${displayName(service)}" ${path}.targetPort must be a valid non-empty port name.`,
          ...service.source,
          path: `${path}.targetPort`,
          resourceId: service.id,
        })
      }
    } else {
      diagnostics.push({
        id: `service-target-port-type-${service.id}-${index}`,
        severity: 'error',
        message: `Service "${displayName(service)}" ${path}.targetPort must be a number or a non-empty port name.`,
        ...service.source,
        path: `${path}.targetPort`,
        resourceId: service.id,
      })
    }
  }
}

function validateServiceTargetResolution(
  service: NormalizedResource,
  matchingPods: ResourceNode[],
  diagnostics: Diagnostic[],
): void {
  if (!Array.isArray(service.spec.ports) || matchingPods.length === 0) return
  const containerPorts = matchingPods.flatMap((pod) =>
    pod.containers.flatMap((container) => container.ports),
  )

  for (const [index, port] of service.spec.ports.entries()) {
    if (!isRecord(port)) continue
    const targetPort = port.targetPort ?? port.port
    if (typeof targetPort === 'number' && !containerPorts.some((candidate) => candidate.containerPort === targetPort)) {
      diagnostics.push({
        id: `service-target-port-mismatch-${service.id}-${index}`,
        severity: 'warning',
        message: `Service "${displayName(service)}" targetPort ${targetPort} does not match any declared containerPort on selected Pods; containerPort is informational and a process may still listen on that port.`,
        ...service.source,
        path: `spec.ports[${index}].targetPort`,
        resourceId: service.id,
      })
    }
    if (typeof targetPort === 'string' && !containerPorts.some((candidate) => candidate.name === targetPort)) {
      diagnostics.push({
        id: `service-target-port-unresolved-${service.id}-${index}`,
        severity: 'warning',
        message: `Unresolved named targetPort "${targetPort}" on Service "${displayName(service)}": no selected Pod container declares that port name.`,
        ...service.source,
        path: `spec.ports[${index}].targetPort`,
        resourceId: service.id,
      })
    }
  }
}

export function buildResourceGraph(
  resources: NormalizedResource[],
  initialDiagnostics: Diagnostic[] = [],
): ResourceGraph {
  const diagnostics = [...initialDiagnostics]
  const nodes: ResourceNode[] = []
  const edges: ResourceRelationship[] = []
  const nodesById = new Map<string, ResourceNode>()
  const deploymentReplicaCounts = new Map<string, number>()

  for (const resource of resources) {
    const node: ResourceNode = {
      id: resource.id,
      kind: resource.kind,
      name: resource.name,
      namespace: resource.namespace,
      scope: resource.scope,
      category: categoryForKind(resource.kind),
      provenance: 'declared',
      source: { ...resource.source },
      labels: { ...resource.labels },
      containers: resource.kind === 'Pod' ? summarizeContainers(resource.spec) : [],
      raw: redactResource(resource.raw),
      synthetic: false,
      ...(resource.nameIsPlaceholder ? { nameIsPlaceholder: true } : {}),
    }

    if (isSelectorWorkload(resource) && resource.kind === 'Deployment') {
      const replicas = deploymentReplicas(resource, diagnostics)
      if (replicas !== undefined) {
        node.replicas = replicas
        deploymentReplicaCounts.set(resource.id, replicas)
      }
    }

    nodes.push(node)
    nodesById.set(node.id, node)
  }

  let expectedNodeCount = 0
  let globalCapWarningEmitted = false
  for (const deployment of resources) {
    if (!isSelectorWorkload(deployment) || deployment.kind !== 'Deployment') continue
    const replicas = deploymentReplicaCounts.get(deployment.id)
    if (replicas === undefined) continue

    const template = deploymentTemplate(deployment)
    const replicaSetId = `${deployment.id}/expected-replicaset`
    const replicaSet: ResourceNode = {
      id: replicaSetId,
      resourceId: deployment.id,
      kind: 'ReplicaSet',
      name: `${deployment.name} · expected ReplicaSet`,
      namespace: deployment.namespace,
      scope: deployment.scope,
      category: 'workload',
      provenance: 'expected',
      source: { ...deployment.source },
      labels: { ...template.labels },
      replicas,
      containers: [],
      synthetic: true,
    }
    nodes.push(replicaSet)
    nodesById.set(replicaSetId, replicaSet)
    edges.push(
      relationship(
        deployment.id,
        replicaSetId,
        'inferred',
        'expects ReplicaSet',
        `Expected controller behaviour: Deployment "${displayName(deployment)}" creates a ReplicaSet; this is not an observed object.`,
      ),
    )

    const remainingBudget = Math.max(0, MAX_TOTAL_EXPECTED_NODES - expectedNodeCount - 1)
    const renderedPods = Math.min(replicas, MAX_EXPECTED_PODS, remainingBudget)
    if (renderedPods <= 0 && remainingBudget <= 0) {
      nodes.pop()
      nodesById.delete(replicaSetId)
      edges.pop()
      if (!globalCapWarningEmitted) {
        diagnostics.push({
          id: 'global-expected-node-cap',
          severity: 'warning',
          message: `The global expected-node cap of ${MAX_TOTAL_EXPECTED_NODES} was reached; additional expected resources are omitted.`,
        })
        globalCapWarningEmitted = true
      }
      continue
    }
    expectedNodeCount += renderedPods + 1

    const expectedPods: ResourceNode[] = Array.from({ length: renderedPods }, (_, index) => ({
      id: `${deployment.id}/expected-pod-${index + 1}`,
      resourceId: deployment.id,
      kind: 'Pod',
      name: `${deployment.name} · expected Pod ${index + 1}`,
      namespace: deployment.namespace,
      scope: deployment.scope,
      category: 'workload',
      provenance: 'expected',
      source: { ...deployment.source },
      labels: { ...template.labels },
      containers: template.containers.map((container) => ({
        ...container,
        ports: container.ports.map((port) => ({ ...port })),
      })),
      synthetic: true,
    }))

    if (renderedPods > POD_GROUP_THRESHOLD) {
      const groupId = `${deployment.id}/expected-pod-group`
      const group: ResourceNode = {
        id: groupId,
        resourceId: deployment.id,
        kind: 'PodGroup',
        name: `${deployment.name} · ${renderedPods} expected Pods`,
        namespace: deployment.namespace,
        scope: deployment.scope,
        category: 'workload',
        provenance: 'expected',
        source: { ...deployment.source },
        labels: { ...template.labels },
        replicas: renderedPods,
        memberCount: renderedPods,
        members: expectedPods,
        containers: [],
        synthetic: true,
      }
      nodes.push(group)
      nodesById.set(groupId, group)
      edges.push(
        relationship(
          replicaSetId,
          groupId,
          'inferred',
          `expects ${renderedPods} Pods`,
          `Expected controller behaviour: the ReplicaSet for Deployment "${displayName(deployment)}" maintains this expandable group of ${renderedPods} expected Pods; they are not observed objects.`,
        ),
      )
    } else {
      for (const pod of expectedPods) {
        nodes.push(pod)
        nodesById.set(pod.id, pod)
        edges.push(
          relationship(
            replicaSetId,
            pod.id,
            'inferred',
            'expects Pod',
            `Expected controller behaviour: the ReplicaSet for Deployment "${displayName(deployment)}" maintains this Pod; it is not an observed object.`,
          ),
        )
      }
    }

    if (replicas > renderedPods) {
      const globallyCapped = renderedPods === remainingBudget && remainingBudget < Math.min(replicas, MAX_EXPECTED_PODS)
      diagnostics.push({
        id: globallyCapped ? `global-expected-node-cap-${deployment.id}` : `deployment-pod-truncation-${deployment.id}`,
        severity: 'warning',
        message: globallyCapped
          ? `The global expected-node cap of ${MAX_TOTAL_EXPECTED_NODES} was reached; additional expected resources are omitted.`
          : `Deployment "${displayName(deployment)}" declares ${replicas} replicas; rendering ${renderedPods} expected Pods and omitting the additional expected Pods.`,
        ...deployment.source,
        resourceId: deployment.id,
      })
    }
  }

  const pods = nodes.flatMap((node) => node.kind === 'Pod' ? [node] : node.kind === 'PodGroup' ? node.members ?? [] : [])
  const podTargets = new Map<string, string>()
  for (const node of nodes) {
    if (node.kind === 'PodGroup') {
      for (const member of node.members ?? []) podTargets.set(member.id, node.id)
    }
  }
  for (const service of resources) {
    if (!isCoreService(service)) continue

    if (service.spec.type === 'ExternalName') {
      diagnostics.push({
        id: `service-external-name-${service.id}`,
        severity: 'info',
        message: `ExternalName Service "${displayName(service)}" maps its cluster DNS name to ${typeof service.spec.externalName === 'string' ? service.spec.externalName : 'the configured external name'} using a CNAME record; it does not select Pods.`,
        ...service.source,
        resourceId: service.id,
      })
      continue
    }

    validateServicePortDefinitions(service, diagnostics)

    const selector = stringRecord(service.spec.selector)
    if (Object.keys(selector).length === 0) {
      diagnostics.push({
        id: `service-selectorless-${service.id}`,
        severity: 'info',
        message: `Service "${displayName(service)}" has no selector; EndpointSlice objects are not created automatically and must be managed separately.`,
        ...service.source,
        resourceId: service.id,
      })
      continue
    }

    const matchingPods =
      Object.keys(selector).length === 0
        ? []
        : pods.filter(
            (pod) => pod.namespace === service.namespace && matchesLabels(selector, pod.labels),
          )

    validateServiceTargetResolution(service, matchingPods, diagnostics)

    const selectorTargets = new Map<string, ResourceNode>()
    for (const pod of matchingPods) {
      const targetId = podTargets.get(pod.id) ?? pod.id
      if (!selectorTargets.has(targetId)) selectorTargets.set(targetId, pod)
    }

    for (const [targetId, pod] of selectorTargets) {
      const labels = formatLabels(selector)
      const isGroup = podTargets.get(pod.id) === targetId
      edges.push(
        relationship(
          service.id,
          targetId,
          'selector',
          `selects ${labels}`,
          isGroup
            ? `Service "${displayName(service)}" selects an expandable group of expected Pods using matched labels ${labels} in the same namespace.`
            : `Service "${displayName(service)}" selects Pod "${displayName(pod)}" in the same namespace using matched labels ${labels}.`,
          { ...selector },
        ),
      )
    }

    if (matchingPods.length === 0) {
      const scaledToZero = resources.some((workload) =>
        isSelectorWorkload(workload) &&
        workload.kind === 'Deployment' &&
        workload.namespace === service.namespace &&
        workload.spec.replicas === 0 &&
        matchesLabels(selector, deploymentTemplate(workload).labels),
      )
      diagnostics.push({
        id: scaledToZero ? `service-scaled-zero-${service.id}` : `service-no-matching-pods-${service.id}`,
        severity: 'warning',
        message: scaledToZero
          ? `Service "${displayName(service)}" selector ${formatLabels(selector)} matched no declared or expected Pods because the matching workload is scaled to 0.`
          : `Service "${displayName(service)}" selector ${formatLabels(selector)} matched no declared or expected Pods in its namespace.`,
        ...service.source,
        resourceId: service.id,
      })
    }
  }

  return { nodes, edges, diagnostics }
}

export function analyzeManifest(
  source: string,
  fileName?: string,
  previousAnalysis?: AnalysisResult,
): AnalysisResult {
  const parsed = parseManifest(source, fileName)
  const hasGlobalError = parsed.diagnostics.some(
    (diagnostic) => diagnostic.severity === 'error' && diagnostic.document === undefined,
  )
  const invalidDocuments = new Set<number>()
  if (hasGlobalError) {
    for (let index = 0; index < parsed.documentCount; index += 1) invalidDocuments.add(index)
  } else {
    for (const diagnostic of parsed.diagnostics) {
      if (diagnostic.severity === 'error' && diagnostic.document !== undefined) {
        invalidDocuments.add(diagnostic.document)
      }
    }
  }

  let currentResources = parsed.resources.filter((resource) => !invalidDocuments.has(resource.source.document))
  let currentGraph = buildResourceGraph(currentResources, parsed.diagnostics)
  const initialInvalidCount = invalidDocuments.size
  for (const diagnostic of currentGraph.diagnostics) {
    if (diagnostic.severity === 'error' && diagnostic.document !== undefined) {
      invalidDocuments.add(diagnostic.document)
    }
  }
  if (invalidDocuments.size !== initialInvalidCount) {
    currentResources = parsed.resources.filter((resource) => !invalidDocuments.has(resource.source.document))
    currentGraph = buildResourceGraph(currentResources, currentGraph.diagnostics)
  }

  const documents: DocumentAnalysis[] = []
  const staleResources: NormalizedResource[] = []
  const staleNodes: ResourceNode[] = []
  for (let document = 0; document < parsed.documentCount; document += 1) {
    if (!invalidDocuments.has(document)) {
      documents.push({
        document,
        valid: true,
        stale: false,
        resourceIds: currentResources.filter((resource) => resource.source.document === document).map((resource) => resource.id),
        diagnostics: [],
      })
      continue
    }

    const previousDocument = previousAnalysis?.documents.find((candidate) => candidate.document === document)
    const canRestore = previousAnalysis && previousDocument && (previousDocument.valid || previousDocument.stale)
    if (canRestore) {
      staleResources.push(...previousAnalysis.resources
        .filter((resource) => resource.source.document === document)
        .map((resource) => ({ ...resource, stale: true })))
      staleNodes.push(...previousAnalysis.graph.nodes
        .filter((node) => node.source?.document === document)
        .map((node) => ({ ...node, stale: true })))
      documents.push({
        document,
        valid: false,
        stale: true,
        resourceIds: previousDocument.resourceIds,
        diagnostics: [],
      })
    } else {
      documents.push({ document, valid: false, stale: false, resourceIds: [], diagnostics: [] })
    }
  }

  const nodes = [...currentGraph.nodes]
  const nodeIds = new Set(nodes.map((node) => node.id))
  for (const staleNode of staleNodes) {
    if (!nodeIds.has(staleNode.id)) {
      nodes.push(staleNode)
      nodeIds.add(staleNode.id)
    }
  }

  const currentEdgeIds = new Set(currentGraph.edges.map((edge) => edge.id))
  const staleNodeIds = new Set(staleNodes.map((node) => node.id))
  const staleEdges = (previousAnalysis?.graph.edges ?? [])
    .filter((edge) => {
      if (currentEdgeIds.has(edge.id) || !nodeIds.has(edge.source) || !nodeIds.has(edge.target)) return false
      return staleNodeIds.has(edge.source) || staleNodeIds.has(edge.target)
    })
    .map((edge) => ({ ...edge, stale: true }))

  const supplementalDiagnostics = documents.flatMap((document): Diagnostic[] => {
    if (document.valid) return []
    return [{
      id: document.stale ? `document-stale-${document.document}` : `document-no-valid-${document.document}`,
      severity: 'info',
      message: document.stale
        ? `Document ${document.document + 1} is invalid; showing its last valid configuration.`
        : `Document ${document.document + 1} has no valid configuration yet.`,
      document: document.document,
      file: fileName,
    }]
  })
  const diagnostics = [...currentGraph.diagnostics, ...supplementalDiagnostics]
    .filter((diagnostic, index, all) => all.findIndex((candidate) => candidate.id === diagnostic.id) === index)
  const graph = {
    nodes,
    edges: [...currentGraph.edges, ...staleEdges],
    diagnostics,
  }
  const documentedResults = documents.map((document) => ({
    ...document,
    diagnostics: diagnostics.filter((diagnostic) => diagnostic.document === document.document),
  }))
  const valid = !hasGlobalError && documentedResults.every((document) => document.valid) && !hasErrors(diagnostics)

  return {
    valid,
    resources: [...currentResources, ...staleResources],
    graph,
    diagnostics,
    documents: documentedResults,
  }
}

const REDACTED_VALUE = '••••••'
const LAST_APPLIED_ANNOTATION = 'kubectl.kubernetes.io/last-applied-configuration'

function cloneValue(value: unknown, seen: WeakMap<object, unknown>): unknown {
  if ((typeof value !== 'object' && typeof value !== 'function') || value === null) return value

  const existing = seen.get(value)
  if (existing !== undefined) return existing

  if (Array.isArray(value)) {
    const clone: unknown[] = []
    seen.set(value, clone)
    for (const entry of value) clone.push(cloneValue(entry, seen))
    return clone
  }

  if (isRecord(value)) {
    const clone = Object.create(null) as Record<string, unknown>
    seen.set(value, clone)
    for (const [key, entry] of Object.entries(value)) {
      clone[key] = cloneValue(entry, seen)
    }
    return clone
  }

  return value
}

function isManifest(value: unknown): boolean {
  return isRecord(value) && typeof value.apiVersion === 'string' && typeof value.kind === 'string'
}

function isEmbeddedManifest(value: unknown): boolean {
  if (typeof value !== 'string' || value.trim() === '') return false
  try {
    const document = parseDocument(value, { prettyErrors: false })
    if (document.errors.length > 0) return false
    const parsed = document.toJS({ maxAliasCount: 20 }) as unknown
    return isManifest(parsed) || (isRecord(parsed) && Array.isArray(parsed.items) && parsed.items.some(isManifest))
  } catch {
    return false
  }
}

function redactSecretFields(resource: Record<string, unknown>): void {
  if (resource.kind !== 'Secret') return
  for (const field of ['data', 'stringData']) {
    if (!Object.hasOwn(resource, field)) continue
    const values = resource[field]
    if (!isRecord(values)) {
      resource[field] = REDACTED_VALUE
      continue
    }
    for (const key of Object.keys(values)) values[key] = REDACTED_VALUE
  }
}

function redactTree(value: unknown, seen: WeakSet<object>): void {
  if (typeof value !== 'object' || value === null || seen.has(value)) return
  seen.add(value)

  if (Array.isArray(value)) {
    for (const entry of value) redactTree(entry, seen)
    return
  }
  if (!isRecord(value)) return

  redactSecretFields(value)
  if (isRecord(value.metadata) && isRecord(value.metadata.annotations)) {
    for (const [key, annotation] of Object.entries(value.metadata.annotations)) {
      if (key === LAST_APPLIED_ANNOTATION || isEmbeddedManifest(annotation)) {
        value.metadata.annotations[key] = REDACTED_VALUE
      }
    }
  }
  for (const entry of Object.values(value)) redactTree(entry, seen)
}

export function redactResource(raw: Record<string, unknown>): Record<string, unknown> {
  const redacted = cloneValue(raw, new WeakMap()) as Record<string, unknown>
  redactTree(redacted, new WeakSet())
  return redacted
}

function redactedAnnotations(value: unknown): Record<string, string> {
  const annotations = stringRecord(value)
  for (const [key, annotation] of Object.entries(annotations)) {
    if (key === LAST_APPLIED_ANNOTATION || isEmbeddedManifest(annotation)) {
      annotations[key] = REDACTED_VALUE
    }
  }
  return annotations
}

function safeParserMessage(message: string, source: string): string {
  return /kind:\s*Secret\b|last-applied-configuration/.test(source)
    ? 'Details redacted because this input may contain sensitive values.'
    : message
}
