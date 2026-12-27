// SPDX-License-Identifier: AGPL-3.0-only
import { explicitReference } from './shared'
import { displayName, isEmptyLabelSelector, isRecord } from '../model'
import { eligibleNodes, hasSchedulingRules } from './scheduling'
import type { NormalizedResource } from '../model'
import type { LabelSelector } from '../model'
import type { ResourceReference } from './shared'

function named(
  path: string,
  apiVersion: string,
  kind: string,
  name: unknown,
  namespace: string,
  optional = false,
  requiresGrant = false,
): ResourceReference[] {
  return typeof name === 'string' && name !== ''
    ? [explicitReference(path, apiVersion, kind, name, namespace, { optional, requiresGrant })]
    : []
}

function selector(path: string, selector: unknown, namespace: string, optional = false): ResourceReference[] {
  if (!isRecord(selector)) return []
  return [{
    path,
    target: { apiVersion: 'v1', kind: 'Pod', namespace, name: '' },
    type: 'selector',
    selector: selector as LabelSelector,
    optional,
  }]
}

const CONTAINER_FIELDS = ['containers', 'initContainers', 'ephemeralContainers'] as const

function records(value: unknown): Array<{ entry: Record<string, unknown>; index: number }> {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry, index) => isRecord(entry) ? [{ entry, index }] : [])
}

/** Kubernetes puts this ConfigMap in every namespace, so no project declares it. */
const CLUSTER_CA_CONFIG_MAP = 'kube-root-ca.crt'

/** A ConfigMap or Secret that a Pod reads. Kubernetes starts the Pod without it when `optional` is true. */
function configSource(path: string, kind: 'ConfigMap' | 'Secret', source: unknown, namespace: string): ResourceReference[] {
  if (!isRecord(source)) return []
  if (kind === 'ConfigMap' && source.name === CLUSTER_CA_CONFIG_MAP) return []
  const field = kind === 'Secret' && source.secretName !== undefined ? 'secretName' : 'name'
  return named(`${path}.${field}`, 'v1', kind, source[field], namespace, source.optional === true)
}

function volumeReferences(path: string, volume: Record<string, unknown>, namespace: string): ResourceReference[] {
  const claim = volume.persistentVolumeClaim
  const projected = isRecord(volume.projected) ? volume.projected.sources : undefined
  return [
    ...configSource(`${path}.configMap`, 'ConfigMap', volume.configMap, namespace),
    ...configSource(`${path}.secret`, 'Secret', volume.secret, namespace),
    ...(isRecord(claim) ? named(`${path}.persistentVolumeClaim.claimName`, 'v1', 'PersistentVolumeClaim', claim.claimName, namespace) : []),
    ...records(projected).flatMap(({ entry, index }) => [
      ...configSource(`${path}.projected.sources[${index}].configMap`, 'ConfigMap', entry.configMap, namespace),
      ...configSource(`${path}.projected.sources[${index}].secret`, 'Secret', entry.secret, namespace),
    ]),
  ]
}

function containerReferences(path: string, container: Record<string, unknown>, namespace: string): ResourceReference[] {
  return [
    ...records(container.env).flatMap(({ entry, index }) => isRecord(entry.valueFrom) ? [
      ...configSource(`${path}.env[${index}].valueFrom.configMapKeyRef`, 'ConfigMap', entry.valueFrom.configMapKeyRef, namespace),
      ...configSource(`${path}.env[${index}].valueFrom.secretKeyRef`, 'Secret', entry.valueFrom.secretKeyRef, namespace),
    ] : []),
    ...records(container.envFrom).flatMap(({ entry, index }) => [
      ...configSource(`${path}.envFrom[${index}].configMapRef`, 'ConfigMap', entry.configMapRef, namespace),
      ...configSource(`${path}.envFrom[${index}].secretRef`, 'Secret', entry.secretRef, namespace),
    ]),
  ]
}

function podSpecReferences(path: string, spec: Record<string, unknown>, namespace: string): ResourceReference[] {
  return [
    ...named(`${path}.serviceAccountName`, 'v1', 'ServiceAccount', spec.serviceAccountName, namespace, spec.serviceAccountName === 'default'),
    ...named(`${path}.nodeName`, 'v1', 'Node', spec.nodeName, ''),
    ...named(`${path}.priorityClassName`, 'scheduling.k8s.io/v1', 'PriorityClass', spec.priorityClassName, '', true),
    ...named(`${path}.runtimeClassName`, 'node.k8s.io/v1', 'RuntimeClass', spec.runtimeClassName, '', true),
    ...records(spec.volumes).flatMap(({ entry, index }) => volumeReferences(`${path}.volumes[${index}]`, entry, namespace)),
    ...CONTAINER_FIELDS.flatMap((field) => records(spec[field]).flatMap(({ entry, index }) =>
      containerReferences(`${path}.${field}[${index}]`, entry, namespace))),
    ...records(spec.imagePullSecrets).flatMap(({ entry, index }) =>
      named(`${path}.imagePullSecrets[${index}].name`, 'v1', 'Secret', entry.name, namespace)),
  ]
}

export function podReferences(resource: NormalizedResource): ResourceReference[] {
  return podSpecReferences('spec', resource.spec, resource.namespace)
}

/** What the Pods of a workload will need, read from its Pod template. */
export function podTemplateReferences(resource: NormalizedResource): ResourceReference[] {
  return templateReferences('spec', resource.spec, resource.namespace)
}

export function cronJobReferences(resource: NormalizedResource): ResourceReference[] {
  const jobTemplate = resource.spec.jobTemplate
  if (!isRecord(jobTemplate) || !isRecord(jobTemplate.spec)) return []
  return templateReferences('spec.jobTemplate.spec', jobTemplate.spec, resource.namespace)
}

function templateReferences(path: string, owner: Record<string, unknown>, namespace: string): ResourceReference[] {
  const template = owner.template
  if (!isRecord(template) || !isRecord(template.spec)) return []
  return podSpecReferences(`${path}.template.spec`, template.spec, namespace)
}

export function statefulSetReferences(resource: NormalizedResource): ResourceReference[] {
  return [
    // Optional: the Pods run without this Service, they only lose their stable DNS names.
    ...named('spec.serviceName', 'v1', 'Service', resource.spec.serviceName, resource.namespace, true),
    ...podTemplateReferences(resource),
  ]
}

export function podSchedulingReferences(resource: NormalizedResource, allResources: NormalizedResource[]): ResourceReference[] {
  if (typeof resource.spec.nodeName === 'string' && resource.spec.nodeName !== '' || !hasSchedulingRules(resource)) return []
  return eligibleNodes(resource, allResources).map((node) => ({
    path: 'spec scheduling',
    target: { apiVersion: node.apiVersion, kind: 'Node', namespace: '', name: node.name },
    type: 'inferred' as const,
  }))
}

export function ingressReferences(resource: NormalizedResource): ResourceReference[] {
  const refs: ResourceReference[] = []
  const spec = resource.spec
  if (isRecord(spec.defaultBackend) && isRecord(spec.defaultBackend.service)) {
    refs.push(...named('spec.defaultBackend.service.name', 'v1', 'Service', spec.defaultBackend.service.name, resource.namespace))
  }
  const rules = Array.isArray(spec.rules) ? spec.rules : []
  for (const [ruleIndex, rule] of rules.entries()) {
    if (!isRecord(rule) || !isRecord(rule.http) || !Array.isArray(rule.http.paths)) continue
    for (const [pathIndex, path] of rule.http.paths.entries()) {
      if (!isRecord(path) || !isRecord(path.backend) || !isRecord(path.backend.service)) continue
      refs.push(...named(`spec.rules[${ruleIndex}].http.paths[${pathIndex}].backend.service.name`, 'v1', 'Service', path.backend.service.name, resource.namespace))
    }
  }
  return refs
}

/** Routes may also name other kinds of backend, such as a ServiceImport from another cluster. */
export function isServiceBackend(backend: Record<string, unknown>): boolean {
  return (backend.kind === undefined || backend.kind === 'Service') && !backend.group
}

export function gatewayRouteReferences(resource: NormalizedResource): ResourceReference[] {
  const refs: ResourceReference[] = []
  for (const [index, parent] of (Array.isArray(resource.spec.parentRefs) ? resource.spec.parentRefs : []).entries()) {
    if (!isRecord(parent)) continue
    refs.push(...named(`spec.parentRefs[${index}].name`, 'gateway.networking.k8s.io/v1', 'Gateway', parent.name, typeof parent.namespace === 'string' ? parent.namespace : resource.namespace))
  }
  const rules = Array.isArray(resource.spec.rules) ? resource.spec.rules : []
  const backends = [
    ...(Array.isArray(resource.spec.backendRefs) ? resource.spec.backendRefs.map((backend, index) => ({ backend, path: `spec.backendRefs[${index}].name` })) : []),
    ...rules.flatMap((rule, ruleIndex) => isRecord(rule) && Array.isArray(rule.backendRefs)
      ? rule.backendRefs.map((backend, backendIndex) => ({ backend, path: `spec.rules[${ruleIndex}].backendRefs[${backendIndex}].name` }))
      : []),
  ]
  for (const entry of backends) {
    if (!isRecord(entry.backend) || !isServiceBackend(entry.backend)) continue
    const backend = entry.backend
    const namespace = typeof backend.namespace === 'string' ? backend.namespace : resource.namespace
    refs.push(...named(entry.path, 'v1', 'Service', backend.name, namespace, false, namespace !== resource.namespace))
  }
  return refs
}

/** A NetworkPolicy with an empty podSelector applies to its whole Namespace, so it links to that Namespace when declared. */
export function networkPolicyReferences(resource: NormalizedResource, allResources: NormalizedResource[] = []): ResourceReference[] {
  const podSelector = resource.spec.podSelector
  const namespaceDeclared = allResources.some((item) => item.kind === 'Namespace' && item.name === resource.namespace)
  if (namespaceDeclared && isRecord(podSelector) && isEmptyLabelSelector(podSelector as LabelSelector)) {
    return [explicitReference('spec.podSelector', 'v1', 'Namespace', resource.namespace, '', {
      label: 'applies to all Pods in',
      explanation: `NetworkPolicy "${displayName(resource)}" has an empty podSelector, so it applies to every Pod in Namespace "${resource.namespace}".`,
    })]
  }
  return selector('spec.podSelector', podSelector, resource.namespace)
}

export function endpointSliceReferences(resource: NormalizedResource): ResourceReference[] {
  const serviceName = resource.labels['kubernetes.io/service-name']
  return named('metadata.labels["kubernetes.io/service-name"]', 'v1', 'Service', serviceName, resource.namespace)
}

export function persistentVolumeReferences(resource: NormalizedResource): ResourceReference[] {
  if (!isRecord(resource.spec.claimRef)) return []
  const claim = resource.spec.claimRef
  return named('spec.claimRef.name', 'v1', 'PersistentVolumeClaim', claim.name, typeof claim.namespace === 'string' ? claim.namespace : resource.namespace, true)
}

export function persistentVolumeClaimReferences(resource: NormalizedResource): ResourceReference[] {
  return named('spec.volumeName', 'v1', 'PersistentVolume', resource.spec.volumeName, '', true)
}

export function volumeAttachmentReferences(resource: NormalizedResource): ResourceReference[] {
  const refs = named('spec.source.persistentVolumeName', 'v1', 'PersistentVolume', isRecord(resource.spec.source) ? resource.spec.source.persistentVolumeName : undefined, '')
  refs.push(...named('spec.nodeName', 'v1', 'Node', resource.spec.nodeName, ''))
  return refs
}

export function serviceAccountReferences(resource: NormalizedResource): ResourceReference[] {
  const refs: ResourceReference[] = []
  for (const [index, secret] of (Array.isArray(resource.spec.secrets) ? resource.spec.secrets : []).entries()) {
    if (isRecord(secret)) refs.push(...named(`spec.secrets[${index}].name`, 'v1', 'Secret', secret.name, resource.namespace))
  }
  for (const [index, secret] of (Array.isArray(resource.spec.imagePullSecrets) ? resource.spec.imagePullSecrets : []).entries()) {
    if (isRecord(secret)) refs.push(...named(`spec.imagePullSecrets[${index}].name`, 'v1', 'Secret', secret.name, resource.namespace))
  }
  return refs
}

function subjects(resource: NormalizedResource): ResourceReference[] {
  const refs: ResourceReference[] = []
  for (const [index, subject] of (Array.isArray(resource.spec.subjects) ? resource.spec.subjects : []).entries()) {
    if (!isRecord(subject) || subject.kind !== 'ServiceAccount') continue
    refs.push(...named(`spec.subjects[${index}].name`, 'v1', 'ServiceAccount', subject.name, typeof subject.namespace === 'string' ? subject.namespace : resource.namespace, subject.name === 'default'))
  }
  return refs
}

export function roleBindingReferences(resource: NormalizedResource): ResourceReference[] {
  const refs: ResourceReference[] = []
  if (isRecord(resource.spec.roleRef)) {
    const role = resource.spec.roleRef
    if (role.kind === 'Role' || role.kind === 'ClusterRole') {
      refs.push(...named('spec.roleRef.name', 'rbac.authorization.k8s.io/v1', role.kind, role.name, role.kind === 'Role' ? resource.namespace : ''))
    }
  }
  refs.push(...subjects(resource))
  return refs
}

export function clusterRoleBindingReferences(resource: NormalizedResource): ResourceReference[] {
  const refs: ResourceReference[] = []
  if (isRecord(resource.spec.roleRef)) {
    refs.push(...named('spec.roleRef.name', 'rbac.authorization.k8s.io/v1', 'ClusterRole', resource.spec.roleRef.name, ''))
  }
  refs.push(...subjects(resource))
  return refs
}

export function hpaReferences(resource: NormalizedResource): ResourceReference[] {
  if (!isRecord(resource.spec.scaleTargetRef)) return []
  const target = resource.spec.scaleTargetRef
  if (typeof target.apiVersion !== 'string' || typeof target.kind !== 'string') return []
  return named('spec.scaleTargetRef.name', target.apiVersion, target.kind, target.name, resource.namespace)
}

export function pdbReferences(resource: NormalizedResource): ResourceReference[] {
  return selector('spec.selector', resource.spec.selector, resource.namespace, true)
}

export function namespaceReferences(resource: NormalizedResource): ResourceReference[] {
  return named('metadata.namespace', 'v1', 'Namespace', resource.namespace, '', true)
}

export function crdReferences(resource: NormalizedResource, allResources: NormalizedResource[] = [resource]): ResourceReference[] {
  const names = resource.spec.names
  if (typeof resource.spec.group !== 'string' || !isRecord(names) || typeof names.kind !== 'string') return []
  return allResources.filter((candidate) => {
    const group = candidate.apiVersion.split('/')[0]
    return group === resource.spec.group && candidate.kind === names.kind
  }).map((candidate) => ({
    path: 'spec.names.kind',
    target: { apiVersion: candidate.apiVersion, kind: candidate.kind, namespace: candidate.namespace, name: candidate.name },
    type: 'inferred' as const,
    optional: true,
  }))
}
