// SPDX-License-Identifier: AGPL-3.0-only
import { categoryForKind, isRecord, resourceScope, stringRecord, summarizeContainers } from '../core/model'
import { redactResource } from '../core/redaction'
import type { Diagnostic, ResourceGraph, ResourceNode, ResourceRelationship } from '../core'
import type { ObservedResource } from '../cluster/types'

function metadataOf(resource: ObservedResource): Record<string, unknown> {
  return isRecord(resource.raw.metadata) ? resource.raw.metadata : {}
}

function specOf(resource: ObservedResource): Record<string, unknown> {
  return isRecord(resource.raw.spec) ? resource.raw.spec : {}
}

function uidOf(resource: ObservedResource): string {
  const uid = metadataOf(resource).uid
  return typeof uid === 'string' && uid ? uid : resource.uid
}

function identityKey(apiVersion: string, kind: string, namespace: string, name: string): string {
  const group = apiVersion.includes('/') ? apiVersion.split('/')[0] : 'core'
  return `${group}/${kind}/${namespace || '<cluster>'}/${name}`
}

function diagnostic(id: string, message: string): Diagnostic {
  return { id, severity: 'warning', message }
}

function observedNode(resource: ObservedResource): ResourceNode {
  const metadata = metadataOf(resource)
  const spec = specOf(resource)
  return {
    id: resource.id,
    resourceId: resource.id,
    kind: resource.kind,
    name: resource.name,
    namespace: resource.namespace,
    scope: resourceScope(resource.apiVersion, resource.kind),
    category: categoryForKind(resource.kind, resource.apiVersion),
    provenance: 'observed',
    observed: {
      uid: uidOf(resource),
      resourceVersion: resource.resourceVersion,
      generation: resource.generation,
      observedAt: resource.observedAt,
      context: resource.context,
    },
    labels: stringRecord(metadata.labels),
    replicas: typeof spec.replicas === 'number' && Number.isFinite(spec.replicas) ? spec.replicas : undefined,
    containers: summarizeContainers(spec),
    raw: redactResource(resource.raw),
    synthetic: false,
  }
}

function ownerReferences(resource: ObservedResource): Array<Record<string, unknown>> {
  const references = metadataOf(resource).ownerReferences
  return Array.isArray(references) ? references.filter(isRecord) : []
}

export function buildObservedGraph(resources: ObservedResource[]): ResourceGraph {
  const nodes: ResourceNode[] = []
  const edges: ResourceRelationship[] = []
  const diagnostics: Diagnostic[] = []
  const byUid = new Map<string, ResourceNode>()
  const byIdentity = new Map<string, ResourceNode>()

  for (const resource of resources) {
    if (resource.kind.toLowerCase() === 'secret' || resource.kind.toLowerCase() === 'secretlist') {
      throw new Error('Secret resources are not accepted in observed graphs.')
    }
    if (byIdentity.has(resource.id)) throw new Error(`Duplicate observed resource identity: ${resource.id}`)
    const node = observedNode(resource)
    nodes.push(node)
    byIdentity.set(resource.id, node)
    byUid.set(uidOf(resource), node)
  }

  for (const resource of resources) {
    const child = byIdentity.get(resource.id)!
    for (const owner of ownerReferences(resource)) {
      const uid = owner.uid
      if (typeof uid !== 'string' || uid === '') continue
      const parent = byUid.get(uid)
      if (!parent) {
        diagnostics.push(diagnostic(
          `missing-owner-${resource.id}-${uid}`,
          `Observed owner UID ${uid} referenced by ${resource.kind} ${resource.namespace ? `${resource.namespace}/` : ''}${resource.name} was not found in this snapshot.`,
        ))
        continue
      }
      edges.push({
        id: `observed:owner:${parent.id}->${child.id}`,
        source: parent.id,
        target: child.id,
        type: 'observed',
        label: 'owner',
        explanation: `The selected API server returned ${child.kind} ${child.name} with an ownerReference to ${parent.kind} ${parent.name} (UID ${uid}).`,
      })
    }
  }

  for (const slice of resources) {
    if (slice.kind !== 'EndpointSlice') continue
    const metadata = metadataOf(slice)
    const labels = stringRecord(metadata.labels)
    const serviceName = labels['kubernetes.io/service-name']
    if (!serviceName) {
      diagnostics.push(diagnostic(`endpoint-slice-service-${slice.id}`, `EndpointSlice ${slice.namespace}/${slice.name} has no service-name label.`))
      continue
    }
    const service = byIdentity.get(identityKey('v1', 'Service', slice.namespace, serviceName))
    if (!service) {
      diagnostics.push(diagnostic(`endpoint-slice-service-${slice.id}`, `EndpointSlice ${slice.namespace}/${slice.name} refers to Service ${slice.namespace}/${serviceName}, which was not found in this snapshot.`))
      continue
    }
    edges.push({
      id: `observed:endpoints:${service.id}->${slice.id}`,
      source: service.id,
      target: slice.id,
      type: 'observed',
      label: 'EndpointSlice',
      explanation: `EndpointSlice ${slice.namespace}/${slice.name} is labelled for Service ${service.namespace}/${serviceName} by the selected API server.`,
    })

    const endpoints = isRecord(slice.raw.endpoints) ? [] : Array.isArray(slice.raw.endpoints) ? slice.raw.endpoints : []
    for (const endpoint of endpoints) {
      if (!isRecord(endpoint)) continue
      const target = isRecord(endpoint.targetRef) ? endpoint.targetRef : undefined
      if (!target || target.kind !== 'Pod' || typeof target.name !== 'string') continue
      const namespace = typeof target.namespace === 'string' ? target.namespace : slice.namespace
      const pod = typeof target.uid === 'string'
        ? byUid.get(target.uid)
        : byIdentity.get(identityKey('v1', 'Pod', namespace, target.name))
      if (!pod) {
        diagnostics.push(diagnostic(`endpoint-pod-${slice.id}-${target.name}`, `EndpointSlice ${slice.namespace}/${slice.name} refers to Pod ${namespace}/${target.name}, which was not found in this snapshot.`))
        continue
      }
      edges.push({
        id: `observed:endpoint:${slice.id}->${pod.id}`,
        source: slice.id,
        target: pod.id,
        type: 'observed',
        label: 'endpoint',
        explanation: `EndpointSlice ${slice.namespace}/${slice.name} lists ${pod.namespace}/${pod.name} as an endpoint with targetRef UID ${typeof target.uid === 'string' ? target.uid : 'not reported'}.`,
      })
    }
  }

  return { nodes, edges, diagnostics }
}
