// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from '../shared'
import { UNCHECKED_SCHEMA, entry, linkNamed, linkSelected, records } from './lookup'
import type { NormalizedResource } from '../../model'
import type { ResourceKindModule, ResourceReference } from '../shared'

const FLEET = 'fleet.cattle.io'

/** Clusters or groups of one target, by name or by label. A target that gives both means the ones that match both. */
function chosenBy(
  all: readonly NormalizedResource[],
  path: string,
  kind: 'Cluster' | 'ClusterGroup',
  namespace: string,
  target: Record<string, unknown>,
): ResourceReference[] {
  const field = kind === 'Cluster' ? 'cluster' : 'clusterGroup'
  const nameField = kind === 'Cluster' ? 'clusterName' : 'clusterGroup'
  const name = target[nameField]
  const selector = target[`${field}Selector`]
  if (selector === undefined) return linkNamed(all, `${path}.${nameField}`, FLEET, kind, namespace, name, 'deploys to')
  const selected = linkSelected(all, `${path}.${field}Selector`, FLEET, kind, selector, [namespace], 'deploys to')
  return name === undefined ? selected : selected.filter((reference) => reference.target.name === name)
}

/** Where a GitRepo or Bundle deploys: each target names clusters or cluster groups. */
function targetLinks(all: readonly NormalizedResource[], resource: NormalizedResource): ResourceReference[] {
  return records(resource.spec.targets).flatMap((target, index) =>
    (['Cluster', 'ClusterGroup'] as const).flatMap((kind) =>
      chosenBy(all, `spec.targets[${index}]`, kind, resource.namespace, target)))
}

const gitRepoKind = defineKind({
  apiVersion: `${FLEET}/v1alpha1`,
  kind: 'GitRepo',
  summary: 'Sends the contents of a Git repository to clusters.',
  explanation: `Fleet watches a Git repository and deploys it to the clusters named in its targets. ${UNCHECKED_SCHEMA}`,
  references: (resource, all = []) => targetLinks(all, resource),
})

const bundleKind = defineKind({
  apiVersion: `${FLEET}/v1alpha1`,
  kind: 'Bundle',
  summary: 'Holds resources that Fleet deploys to clusters.',
  explanation: `Fleet turns each Bundle into resources on the clusters named in its targets. ${UNCHECKED_SCHEMA}`,
  references: (resource, all = []) => targetLinks(all, resource),
})

const clusterGroupKind = defineKind({
  apiVersion: `${FLEET}/v1alpha1`,
  kind: 'ClusterGroup',
  summary: 'Names a set of clusters by label.',
  explanation: `Fleet groups the clusters whose labels match its selector. ${UNCHECKED_SCHEMA}`,
  references: (resource, all = []) => linkSelected(all, 'spec.selector', FLEET, 'Cluster', resource.spec.selector, [resource.namespace], 'groups'),
})

const clusterKind = defineKind({
  apiVersion: `${FLEET}/v1alpha1`,
  kind: 'Cluster',
  summary: 'A cluster that Fleet manages.',
  explanation: `Fleet deploys to this cluster and signs in with its kubeconfig Secret. ${UNCHECKED_SCHEMA}`,
  references: (resource, all = []) => linkNamed(all, 'spec.kubeConfigSecret', '', 'Secret', resource.namespace, resource.spec.kubeConfigSecret, 'signs in with'),
})

export const fleetKinds: ReadonlyArray<readonly [string, ResourceKindModule]> = [
  gitRepoKind, bundleKind, clusterGroupKind, clusterKind,
].map(entry)
