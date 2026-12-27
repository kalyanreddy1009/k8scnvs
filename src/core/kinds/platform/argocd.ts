// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from '../shared'
import { isRecord } from '../../model'
import { UNCHECKED_SCHEMA, entry, findOnlyNamed, linkNamed, linkTo } from './lookup'
import type { NormalizedResource } from '../../model'
import type { ResourceKindModule, ResourceReference } from '../shared'

const ARGO = 'argoproj.io'
const IN_CLUSTER_SERVER = 'https://kubernetes.default.svc'

/** Argo CD deploys to the cluster it runs in only for these two spellings. */
function isInCluster(destination: Record<string, unknown>): boolean {
  return destination.server === IN_CLUSTER_SERVER || destination.name === 'in-cluster'
}

/**
 * The AppProject an Application or ApplicationSet names. Argo CD looks in the object's own namespace first. Failing
 * that, it keeps AppProjects in its own namespace, so the one AppProject of that name in the project is the link.
 * With two or more of that name, the link is not known and none is drawn.
 */
function projectLinks(
  all: readonly NormalizedResource[],
  path: string,
  resource: NormalizedResource,
  name: unknown,
): ResourceReference[] {
  const own = linkNamed(all, path, ARGO, 'AppProject', resource.namespace, name, 'belongs to')
  if (own.length > 0 || typeof name !== 'string') return own
  const only = findOnlyNamed(all, ARGO, 'AppProject', name)
  return only ? [linkTo(path, only, 'belongs to')] : []
}

const applicationKind = defineKind({
  apiVersion: `${ARGO}/v1alpha1`,
  kind: 'Application',
  summary: 'Keeps a Git path in sync with a destination in a cluster.',
  explanation: `Argo CD compares the source with the destination and syncs the difference. ${UNCHECKED_SCHEMA}`,
  references: (resource, all = []) => {
    const destination = isRecord(resource.spec.destination) ? resource.spec.destination : {}
    return [
      ...projectLinks(all, 'spec.project', resource, resource.spec.project),
      ...(isInCluster(destination)
        ? linkNamed(all, 'spec.destination.namespace', '', 'Namespace', '', destination.namespace, 'deploys to')
        : []),
    ]
  },
})

const applicationSetKind = defineKind({
  apiVersion: `${ARGO}/v1alpha1`,
  kind: 'ApplicationSet',
  summary: 'Generates Applications from a template.',
  explanation: `Argo CD creates one Application for each generated item from the template. ${UNCHECKED_SCHEMA}`,
  references: (resource, all = []) => {
    const template = isRecord(resource.spec.template) ? resource.spec.template : {}
    const templateSpec = isRecord(template.spec) ? template.spec : {}
    return projectLinks(all, 'spec.template.spec.project', resource, templateSpec.project)
  },
})

const appProjectKind = defineKind({
  apiVersion: `${ARGO}/v1alpha1`,
  kind: 'AppProject',
  summary: 'Limits which repositories and destinations Applications may use.',
  explanation: `Argo CD checks each Application that belongs to this project against its allowed sources and destinations. ${UNCHECKED_SCHEMA}`,
})

export const argocdKinds: ReadonlyArray<readonly [string, ResourceKindModule]> = [
  applicationKind, applicationSetKind, appProjectKind,
].map(entry)
