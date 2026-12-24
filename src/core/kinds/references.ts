// SPDX-License-Identifier: AGPL-3.0-only
import { explicitReference } from './shared'
import { isRecord } from '../model'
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

export function podReferences(resource: NormalizedResource): ResourceReference[] {
  const refs: ResourceReference[] = []
  const spec = resource.spec
  refs.push(...named('spec.serviceAccountName', 'v1', 'ServiceAccount', spec.serviceAccountName, resource.namespace, spec.serviceAccountName === 'default'))
  if (typeof spec.nodeName === 'string' && spec.nodeName !== '') {
    refs.push(...named('spec.nodeName', 'v1', 'Node', spec.nodeName, ''))
  }
  refs.push(...named('spec.priorityClassName', 'scheduling.k8s.io/v1', 'PriorityClass', spec.priorityClassName, '', true))
  refs.push(...named('spec.runtimeClassName', 'node.k8s.io/v1', 'RuntimeClass', spec.runtimeClassName, '', true))

  if (Array.isArray(spec.volumes)) {
    for (const [index, volume] of spec.volumes.entries()) {
      if (!isRecord(volume)) continue
      if (isRecord(volume.configMap)) refs.push(...named(`spec.volumes[${index}].configMap.name`, 'v1', 'ConfigMap', volume.configMap.name, resource.namespace))
      if (isRecord(volume.secret)) refs.push(...named(`spec.volumes[${index}].secret.secretName`, 'v1', 'Secret', volume.secret.secretName, resource.namespace))
      if (isRecord(volume.persistentVolumeClaim)) refs.push(...named(`spec.volumes[${index}].persistentVolumeClaim.claimName`, 'v1', 'PersistentVolumeClaim', volume.persistentVolumeClaim.claimName, resource.namespace))
    }
  }
  for (const field of ['containers', 'initContainers', 'ephemeralContainers'] as const) {
    const containers = Array.isArray(spec[field]) ? spec[field] : []
    for (const [containerIndex, container] of containers.entries()) {
      if (!isRecord(container)) continue
      if (Array.isArray(container.env)) {
        for (const [envIndex, env] of container.env.entries()) {
          if (!isRecord(env) || !isRecord(env.valueFrom)) continue
          if (isRecord(env.valueFrom.configMapKeyRef)) refs.push(...named(`${field}[${containerIndex}].env[${envIndex}].valueFrom.configMapKeyRef.name`, 'v1', 'ConfigMap', env.valueFrom.configMapKeyRef.name, resource.namespace))
          if (isRecord(env.valueFrom.secretKeyRef)) refs.push(...named(`${field}[${containerIndex}].env[${envIndex}].valueFrom.secretKeyRef.name`, 'v1', 'Secret', env.valueFrom.secretKeyRef.name, resource.namespace))
        }
      }
      if (Array.isArray(container.envFrom)) {
        for (const [envIndex, envFrom] of container.envFrom.entries()) {
          if (!isRecord(envFrom)) continue
          if (isRecord(envFrom.configMapRef)) refs.push(...named(`${field}[${containerIndex}].envFrom[${envIndex}].configMapRef.name`, 'v1', 'ConfigMap', envFrom.configMapRef.name, resource.namespace))
          if (isRecord(envFrom.secretRef)) refs.push(...named(`${field}[${containerIndex}].envFrom[${envIndex}].secretRef.name`, 'v1', 'Secret', envFrom.secretRef.name, resource.namespace))
        }
      }
    }
  }
  if (Array.isArray(spec.imagePullSecrets)) {
    for (const [index, entry] of spec.imagePullSecrets.entries()) {
      if (isRecord(entry)) refs.push(...named(`spec.imagePullSecrets[${index}].name`, 'v1', 'Secret', entry.name, resource.namespace))
    }
  }
  return refs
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

export function networkPolicyReferences(resource: NormalizedResource): ResourceReference[] {
  return selector('spec.podSelector', resource.spec.podSelector, resource.namespace)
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
