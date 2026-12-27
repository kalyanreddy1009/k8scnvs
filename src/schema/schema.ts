// SPDX-License-Identifier: AGPL-3.0-only
import type { ValidateFunction } from 'ajv'
import { isNode, LineCounter } from 'yaml'
import { parseYamlDocuments } from '../core/yamlDocuments'
import type { Document } from 'yaml'
import type { Diagnostic } from '../core'

export const KUBERNETES_SCHEMA_VERSION = 'v1.34.12'
type JsonSchema = Record<string, unknown>
type ResourceKey = string

const loaders: Record<ResourceKey, () => Promise<{ default: JsonSchema }>> = {
  'apps/v1/Deployment': () => import('./schemas/deployment-apps-v1.json'),
  'apps/v1/ReplicaSet': () => import('./schemas/replicaset-apps-v1.json'),
  'apps/v1/StatefulSet': () => import('./schemas/statefulset-apps-v1.json'),
  'apps/v1/DaemonSet': () => import('./schemas/daemonset-apps-v1.json'),
  'batch/v1/Job': () => import('./schemas/job-batch-v1.json'),
  'batch/v1/CronJob': () => import('./schemas/cronjob-batch-v1.json'),
  'v1/Pod': () => import('./schemas/pod-v1.json'),
  'v1/Service': () => import('./schemas/service-v1.json'),
  'networking.k8s.io/v1/Ingress': () => import('./schemas/ingress-networking-v1.json'),
  'networking.k8s.io/v1/NetworkPolicy': () => import('./schemas/networkpolicy-networking-v1.json'),
  'discovery.k8s.io/v1/EndpointSlice': () => import('./schemas/endpointslice-discovery-v1.json'),
  'v1/ConfigMap': () => import('./schemas/configmap-v1.json'),
  'v1/Secret': () => import('./schemas/secret-v1.json'),
  'v1/ResourceQuota': () => import('./schemas/resourcequota-v1.json'),
  'v1/LimitRange': () => import('./schemas/limitrange-v1.json'),
  'v1/PersistentVolume': () => import('./schemas/persistentvolume-v1.json'),
  'v1/PersistentVolumeClaim': () => import('./schemas/persistentvolumeclaim-v1.json'),
  'storage.k8s.io/v1/StorageClass': () => import('./schemas/storageclass-storage-v1.json'),
  'storage.k8s.io/v1/VolumeAttachment': () => import('./schemas/volumeattachment-storage-v1.json'),
  'v1/ServiceAccount': () => import('./schemas/serviceaccount-v1.json'),
  'rbac.authorization.k8s.io/v1/Role': () => import('./schemas/role-rbac-v1.json'),
  'rbac.authorization.k8s.io/v1/RoleBinding': () => import('./schemas/rolebinding-rbac-v1.json'),
  'rbac.authorization.k8s.io/v1/ClusterRole': () => import('./schemas/clusterrole-rbac-v1.json'),
  'rbac.authorization.k8s.io/v1/ClusterRoleBinding': () => import('./schemas/clusterrolebinding-rbac-v1.json'),
  'autoscaling/v2/HorizontalPodAutoscaler': () => import('./schemas/horizontalpodautoscaler-autoscaling-v2.json'),
  'policy/v1/PodDisruptionBudget': () => import('./schemas/poddisruptionbudget-policy-v1.json'),
  'scheduling.k8s.io/v1/PriorityClass': () => import('./schemas/priorityclass-scheduling-v1.json'),
  'v1/Node': () => import('./schemas/node-v1.json'),
  'v1/Namespace': () => import('./schemas/namespace-v1.json'),
  'node.k8s.io/v1/RuntimeClass': () => import('./schemas/runtimeclass-node-v1.json'),
}
// Validators are precompiled by scripts/compile-schemas.mjs so no runtime code generation
// (and therefore no CSP 'unsafe-eval') is needed.
const validatorLoaders: Record<ResourceKey, () => Promise<{ default: ValidateFunction }>> = {
  'apps/v1/Deployment': () => import('./compiled/deployment-apps-v1'),
  'apps/v1/ReplicaSet': () => import('./compiled/replicaset-apps-v1'),
  'apps/v1/StatefulSet': () => import('./compiled/statefulset-apps-v1'),
  'apps/v1/DaemonSet': () => import('./compiled/daemonset-apps-v1'),
  'batch/v1/Job': () => import('./compiled/job-batch-v1'),
  'batch/v1/CronJob': () => import('./compiled/cronjob-batch-v1'),
  'v1/Pod': () => import('./compiled/pod-v1'),
  'v1/Service': () => import('./compiled/service-v1'),
  'networking.k8s.io/v1/Ingress': () => import('./compiled/ingress-networking-v1'),
  'networking.k8s.io/v1/NetworkPolicy': () => import('./compiled/networkpolicy-networking-v1'),
  'discovery.k8s.io/v1/EndpointSlice': () => import('./compiled/endpointslice-discovery-v1'),
  'v1/ConfigMap': () => import('./compiled/configmap-v1'),
  'v1/Secret': () => import('./compiled/secret-v1'),
  'v1/ResourceQuota': () => import('./compiled/resourcequota-v1'),
  'v1/LimitRange': () => import('./compiled/limitrange-v1'),
  'v1/PersistentVolume': () => import('./compiled/persistentvolume-v1'),
  'v1/PersistentVolumeClaim': () => import('./compiled/persistentvolumeclaim-v1'),
  'storage.k8s.io/v1/StorageClass': () => import('./compiled/storageclass-storage-v1'),
  'storage.k8s.io/v1/VolumeAttachment': () => import('./compiled/volumeattachment-storage-v1'),
  'v1/ServiceAccount': () => import('./compiled/serviceaccount-v1'),
  'rbac.authorization.k8s.io/v1/Role': () => import('./compiled/role-rbac-v1'),
  'rbac.authorization.k8s.io/v1/RoleBinding': () => import('./compiled/rolebinding-rbac-v1'),
  'rbac.authorization.k8s.io/v1/ClusterRole': () => import('./compiled/clusterrole-rbac-v1'),
  'rbac.authorization.k8s.io/v1/ClusterRoleBinding': () => import('./compiled/clusterrolebinding-rbac-v1'),
  'autoscaling/v2/HorizontalPodAutoscaler': () => import('./compiled/horizontalpodautoscaler-autoscaling-v2'),
  'policy/v1/PodDisruptionBudget': () => import('./compiled/poddisruptionbudget-policy-v1'),
  'scheduling.k8s.io/v1/PriorityClass': () => import('./compiled/priorityclass-scheduling-v1'),
  'v1/Node': () => import('./compiled/node-v1'),
  'v1/Namespace': () => import('./compiled/namespace-v1'),
  'node.k8s.io/v1/RuntimeClass': () => import('./compiled/runtimeclass-node-v1'),
}
const schemas = new Map<ResourceKey, Promise<JsonSchema>>()
const validators = new Map<ResourceKey, Promise<ValidateFunction>>()

function resourceKey(apiVersion: unknown, kind: unknown): ResourceKey | undefined {
  const key = `${String(apiVersion)}/${String(kind)}` as ResourceKey
  return Object.hasOwn(loaders, key) ? key : undefined
}

export type ValidatorLoader = (key: ResourceKey) => Promise<ValidateFunction>

// A failed load must not stay cached, otherwise every later call fails without retrying.
function forgetOnRejection<T>(cache: Map<ResourceKey, Promise<T>>, key: ResourceKey, pending: Promise<T>): void {
  pending.catch(() => {
    if (cache.get(key) === pending) cache.delete(key)
  })
}

function loadSchema(key: ResourceKey): Promise<JsonSchema> {
  let schema = schemas.get(key)
  if (!schema) {
    schema = loaders[key]().then((module) => module.default)
    schemas.set(key, schema)
    forgetOnRejection(schemas, key, schema)
  }
  return schema
}

function loadCompiledValidator(key: ResourceKey): Promise<ValidateFunction> {
  // Also warm the JSON schema (used by completions) so offline behaviour matches the former runtime compile.
  return Promise.all([validatorLoaders[key](), loadSchema(key)]).then(([module]) => module.default)
}

function loadValidator(key: ResourceKey, load: ValidatorLoader): Promise<ValidateFunction> {
  let validator = validators.get(key)
  if (!validator) {
    validator = load(key)
    validators.set(key, validator)
    forgetOnRejection(validators, key, validator)
  }
  return validator
}

function errorSegments(instancePath: string): string[] {
  return instancePath.split('/').filter(Boolean).map((segment) => segment.replace(/~1/g, '/').replace(/~0/g, '~'))
}

function schemaDiagnostic(
  fileName: string,
  documentIndex: number,
  document: Document,
  lineCounter: LineCounter,
  astPath: Array<string | number>,
  sourcePath: string,
  error: { message?: string },
): Diagnostic {
  const node = document.getIn(astPath, true)
  const offset = isNode(node) ? node.range?.[0] : document.contents?.range?.[0]
  const position = lineCounter.linePos(offset ?? 0)
  return {
    id: `schema-${fileName}-${documentIndex}-${sourcePath}-${error.message}`,
    severity: 'error',
    message: `Kubernetes ${KUBERNETES_SCHEMA_VERSION} schema at ${sourcePath || 'resource'}: ${error.message ?? 'invalid value'}.`,
    file: fileName,
    document: documentIndex,
    line: position.line,
    column: position.col,
    path: sourcePath || undefined,
  }
}

/** The kind has a schema, but its file could not be fetched. Saying nothing would look like a clean result. */
function notLoadedDiagnostic(...args: Parameters<typeof unavailableDiagnostic>): Diagnostic {
  const [, , , , apiVersion, kind] = args
  return {
    ...unavailableDiagnostic(...args),
    severity: 'warning',
    message: `The schema for ${apiVersion} ${kind} could not be loaded, so this resource was not checked against it. Reload the page to try again.`,
  }
}

function unavailableDiagnostic(
  fileName: string,
  documentIndex: number,
  document: Document,
  lineCounter: LineCounter,
  apiVersion: string,
  kind: string,
): Diagnostic {
  const position = lineCounter.linePos(document.contents?.range?.[0] ?? 0)
  return {
    id: `schema-unavailable-${fileName}-${documentIndex}-${apiVersion}-${kind}`,
    severity: 'info',
    message: `schema unavailable for ${apiVersion} ${kind}; this resource remains editable and is not blocked.`,
    file: fileName,
    document: documentIndex,
    line: position.line,
    column: position.col,
  }
}

export async function validateManifestSchemas(
  source: string,
  fileName = 'manifest.yaml',
  loadValidatorFn: ValidatorLoader = loadCompiledValidator,
): Promise<Diagnostic[]> {
  const lineCounter = new LineCounter()
  const documents = parseYamlDocuments(source, {
    version: '1.2', merge: true, lineCounter, prettyErrors: false,
  })
  const jobs: Array<Promise<Diagnostic[]>> = []

  const validateValue = (value: unknown, document: Document, documentIndex: number, prefix: string, astPrefix: Array<string | number>) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return
    const record = value as Record<string, unknown>
    if (typeof record.apiVersion !== 'string' || typeof record.kind !== 'string') return
    const key = resourceKey(record.apiVersion, record.kind)
    if (!key) {
      jobs.push(Promise.resolve([unavailableDiagnostic(fileName, documentIndex, document, lineCounter, record.apiVersion, record.kind)]))
      return
    }
    // A failed load only leaves this resource unchecked; other resources still validate.
    jobs.push(loadValidator(key, loadValidatorFn).then((validate) => {
      if (validate(value)) return []
      return (validate.errors ?? []).slice(0, 50).map((error) => {
        const segments = errorSegments(error.instancePath)
        const path = `${prefix}${prefix && segments.length ? '.' : ''}${segments.join('.')}`
        return schemaDiagnostic(fileName, documentIndex, document, lineCounter, [...astPrefix, ...segments], path, error)
      })
    }, () => [notLoadedDiagnostic(fileName, documentIndex, document, lineCounter, record.apiVersion as string, record.kind as string)]))
  }

  for (const [documentIndex, document] of documents.entries()) {
    if (document.errors.length > 0 || document.contents == null) continue
    let value: unknown
    try {
      value = document.toJS({ maxAliasCount: 100 })
    } catch {
      continue
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) continue
    const record = value as Record<string, unknown>
    if (typeof record.kind === 'string' && record.kind.endsWith('List') && Array.isArray(record.items)) {
      record.items.forEach((item, index) => validateValue(item, document, documentIndex, `items[${index}]`, ['items', index]))
    } else {
      validateValue(value, document, documentIndex, '', [])
    }
  }
  return (await Promise.all(jobs)).flat()
}

function dereference(root: JsonSchema, value: unknown): JsonSchema | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  let schema = value as JsonSchema
  const visited = new Set<string>()
  while (typeof schema.$ref === 'string' && schema.$ref.startsWith('#/') && !visited.has(schema.$ref)) {
    visited.add(schema.$ref)
    const target = schema.$ref.slice(2).split('/').reduce<unknown>((current, segment) =>
      typeof current === 'object' && current !== null ? (current as JsonSchema)[segment] : undefined, root)
    if (typeof target !== 'object' || target === null || Array.isArray(target)) return undefined
    schema = target as JsonSchema
  }
  return schema
}

function schemaAtPath(root: JsonSchema, path: string[]): JsonSchema | undefined {
  let current: JsonSchema | undefined = root
  for (const segment of path) {
    const properties: JsonSchema | undefined = current ? dereference(root, current.properties) : undefined
    current = properties ? dereference(root, properties[segment]) : undefined
  }
  current = current && dereference(root, current)
  if (current?.type === 'array') current = dereference(root, current.items)
  return current
}

function parentPath(source: string, offset: number): string[] {
  const lineStart = source.lastIndexOf('\n', Math.max(0, offset - 1)) + 1
  const lines = source.slice(0, lineStart).split('\n')
  const stack: Array<{ indent: number; path: string[] }> = []
  for (const line of lines) {
    if (/^\s*(?:#|$)/.test(line)) continue
    const indent = /^\s*/.exec(line)?.[0].length ?? 0
    while (stack.length > 0 && stack.at(-1)!.indent >= indent) stack.pop()
    const parent = stack.at(-1)?.path ?? []
    if (/^\s*-\s*/.test(line)) {
      stack.push({ indent, path: parent })
      continue
    }
    const match = /^\s*([A-Za-z_][\w-]*):(?:\s|$)/.exec(line)
    if (match) stack.push({ indent, path: [...parent, match[1]!] })
  }
  return stack.at(-1)?.path ?? []
}

export interface SchemaCompletion {
  label: string
  detail?: string
  insertText: string
}

export async function schemaCompletions(source: string, offset: number): Promise<SchemaCompletion[]> {
  const documents = parseYamlDocuments(source, { version: '1.2', merge: true, prettyErrors: false })
  const document = documents.find((candidate) => {
    const range = candidate.contents?.range
    return range && offset >= range[0] && offset <= range[2]
  }) ?? documents.at(-1)
  if (!document || document.errors.length > 0) return []
  let value: unknown
  try {
    value = document.toJS({ maxAliasCount: 100 })
  } catch {
    return []
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return []
  const record = value as Record<string, unknown>
  const key = resourceKey(record.apiVersion, record.kind)
  if (!key) return []
  const root = await loadSchema(key)
  const parent = schemaAtPath(root, parentPath(source, offset))
  const properties = parent && dereference(root, parent.properties)
  if (!properties) return []
  return Object.entries(properties).map(([label, property]) => {
    const schema = dereference(root, property)
    return {
      label,
      insertText: `${label}: `,
      ...(typeof schema?.description === 'string' ? { detail: schema.description.slice(0, 160) } : {}),
    }
  }).sort((left, right) => left.label.localeCompare(right.label))
}

export function formatManifest(source: string): string {
  const documents = parseYamlDocuments(source, { version: '1.2', merge: true, prettyErrors: false })
  if (documents.some((document) => document.errors.length > 0)) {
    throw new Error('Cannot format invalid YAML; fix syntax errors first.')
  }
  return documents.map((document) => document.toString({ indent: 2, lineWidth: 0 })).join('---\n')
}
