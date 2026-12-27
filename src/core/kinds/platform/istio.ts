// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from '../shared'
import { isRecord } from '../../model'
import type { NormalizedResource } from '../../model'
import type { ResourceKindModule, ResourceReference } from '../shared'
import { UNCHECKED_SCHEMA, entry, linkNamed, records } from './lookup'

const ISTIO = 'networking.istio.io'
const MESH_GATEWAY = 'mesh'
const SERVICE_SUFFIXES = new Set(['', 'svc', 'svc.cluster.local'])

/**
 * The Service a host names: `name`, `name.namespace`, or `name.namespace.svc[.cluster.local]`.
 * A bare name is in the resource's own namespace. Wildcards and other hosts name nothing.
 */
function serviceFromHost(host: unknown, own: string): { name: string; namespace: string } | undefined {
  if (typeof host !== 'string' || host.includes('*')) return undefined
  const parts = host.split('.')
  const name = parts[0] ?? ''
  const namespace = parts.length > 1 ? (parts[1] ?? '') : own
  const suffix = parts.slice(2).join('.')
  return name !== '' && namespace !== '' && SERVICE_SUFFIXES.has(suffix) ? { name, namespace } : undefined
}

function hostLinks(all: readonly NormalizedResource[], path: string, host: unknown, own: string, label: string): ResourceReference[] {
  const service = serviceFromHost(host, own)
  return service ? linkNamed(all, path, '', 'Service', service.namespace, service.name, label) : []
}

/** Routes of every HTTP, TCP, and TLS rule that end at a Service. */
function routeLinks(all: readonly NormalizedResource[], spec: Record<string, unknown>, own: string): ResourceReference[] {
  return ['http', 'tcp', 'tls'].flatMap((protocol) => records(spec[protocol]).flatMap((rule) =>
    records(rule.route).flatMap((route) => isRecord(route.destination)
      ? hostLinks(all, `spec.${protocol}[].route[].destination.host`, route.destination.host, own, 'routes to')
      : [])))
}

/** Gateways are `name` in this namespace or `namespace/name`. The mesh gateway is not a resource. */
function gatewayLinks(all: readonly NormalizedResource[], spec: Record<string, unknown>, own: string): ResourceReference[] {
  const gateways = Array.isArray(spec.gateways) ? spec.gateways : []
  return gateways.flatMap((value) => {
    if (typeof value !== 'string' || value === MESH_GATEWAY) return []
    const slash = value.indexOf('/')
    const namespace = slash >= 0 ? value.slice(0, slash) : own
    const name = slash >= 0 ? value.slice(slash + 1) : value
    return linkNamed(all, 'spec.gateways[]', ISTIO, 'Gateway', namespace, name, 'enters through')
  })
}

const virtualServiceKind = defineKind({
  apiVersion: `${ISTIO}/v1`,
  kind: 'VirtualService',
  summary: 'Routes traffic that reaches a gateway or a mesh host.',
  explanation: `Istio sends matching requests to the destinations in its routes. ${UNCHECKED_SCHEMA}`,
  references: (resource, all = []) => [
    ...gatewayLinks(all, resource.spec, resource.namespace),
    ...routeLinks(all, resource.spec, resource.namespace),
  ],
})

const destinationRuleKind = defineKind({
  apiVersion: `${ISTIO}/v1`,
  kind: 'DestinationRule',
  summary: 'Sets load balancing, connection, and subset policy for a host.',
  explanation: `Istio applies these policies to traffic sent to the host. ${UNCHECKED_SCHEMA}`,
  references: (resource, all = []) => hostLinks(all, 'spec.host', resource.spec.host, resource.namespace, 'shapes traffic to'),
})

const istioGatewayKind = defineKind({
  apiVersion: `${ISTIO}/v1`,
  kind: 'Gateway',
  summary: 'Opens ports and hosts on an Istio gateway proxy.',
  explanation: `Istio configures the gateway proxy with these ports and hosts. ${UNCHECKED_SCHEMA}`,
})

export const istioKinds: ReadonlyArray<readonly [string, ResourceKindModule]> = [
  virtualServiceKind, destinationRuleKind, istioGatewayKind,
].map(entry)
