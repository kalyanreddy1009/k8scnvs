// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from '../shared'
import { isRecord } from '../../model'
import { UNCHECKED_SCHEMA, entry, linkNamed, linkRef, records } from './lookup'
import type { NormalizedResource } from '../../model'
import type { ResourceKindModule, ResourceReference } from '../shared'

const KUSTOMIZE = 'kustomize.toolkit.fluxcd.io'
const HELM = 'helm.toolkit.fluxcd.io'
const SOURCE = 'source.toolkit.fluxcd.io'

/** Flux source references name a kind and a name, and always point into source.toolkit.fluxcd.io. */
const SOURCE_GROUP = { group: SOURCE }

/** A Secret a source reads its credentials from. */
function secretLinks(all: readonly NormalizedResource[], resource: NormalizedResource): ResourceReference[] {
  const secretRef = resource.spec.secretRef
  const name = isRecord(secretRef) ? secretRef.name : undefined
  return linkNamed(all, 'spec.secretRef.name', '', 'Secret', resource.namespace, name, 'signs in with')
}

/** A Namespace the object deploys its contents into. */
function targetNamespaceLinks(all: readonly NormalizedResource[], field: unknown): ResourceReference[] {
  return linkNamed(all, 'spec.targetNamespace', '', 'Namespace', '', field, 'deploys to')
}

const kustomizationKind = defineKind({
  apiVersion: `${KUSTOMIZE}/v1`,
  kind: 'Kustomization',
  summary: 'Applies a path from a source to the cluster on a schedule.',
  explanation: `Flux applies the manifests from its source and waits for the Kustomizations it depends on. ${UNCHECKED_SCHEMA}`,
  references: (resource, all = []) => [
    ...linkRef(all, 'spec.sourceRef', resource.spec.sourceRef, resource.namespace, 'reads from', SOURCE_GROUP),
    ...records(resource.spec.dependsOn).flatMap((dependency) =>
      linkRef(all, 'spec.dependsOn[]', dependency, resource.namespace, 'waits for', { kind: 'Kustomization', group: KUSTOMIZE })),
    ...targetNamespaceLinks(all, resource.spec.targetNamespace),
  ],
})

const helmReleaseKind = defineKind({
  apiVersion: `${HELM}/v2`,
  kind: 'HelmRelease',
  summary: 'Installs and upgrades a Helm chart.',
  explanation: `Flux installs the chart from its source with the values it is given. ${UNCHECKED_SCHEMA}`,
  references: (resource, all = []) => {
    const chart = isRecord(resource.spec.chart) ? resource.spec.chart : {}
    const chartSpec = isRecord(chart.spec) ? chart.spec : {}
    const valueSources = records(resource.spec.valuesFrom).filter((source) => source.kind === 'ConfigMap' || source.kind === 'Secret')
    return [
      ...linkRef(all, 'spec.chart.spec.sourceRef', chartSpec.sourceRef, resource.namespace, 'reads from', SOURCE_GROUP),
      ...linkRef(all, 'spec.chartRef', resource.spec.chartRef, resource.namespace, 'reads from', SOURCE_GROUP),
      ...records(resource.spec.dependsOn).flatMap((dependency) =>
        linkRef(all, 'spec.dependsOn[]', dependency, resource.namespace, 'waits for', { kind: 'HelmRelease', group: HELM })),
      ...valueSources.flatMap((source) => linkRef(all, 'spec.valuesFrom[]', source, resource.namespace, 'configured by', { group: '' })),
      ...targetNamespaceLinks(all, resource.spec.targetNamespace),
    ]
  },
})

const gitRepositoryKind = defineKind({
  apiVersion: `${SOURCE}/v1`,
  kind: 'GitRepository',
  summary: 'Fetches a Git repository for Flux to apply.',
  explanation: `Flux fetches the repository at its interval and publishes each revision as an artifact. ${UNCHECKED_SCHEMA}`,
  references: (resource, all = []) => secretLinks(all, resource),
})

const helmRepositoryKind = defineKind({
  apiVersion: `${SOURCE}/v1`,
  kind: 'HelmRepository',
  summary: 'Points Flux at a Helm chart repository.',
  explanation: `Flux reads the chart index from this repository for HelmCharts and HelmReleases. ${UNCHECKED_SCHEMA}`,
  references: (resource, all = []) => secretLinks(all, resource),
})

const ociRepositoryKind = defineKind({
  apiVersion: `${SOURCE}/v1`,
  kind: 'OCIRepository',
  summary: 'Points Flux at an OCI artifact.',
  explanation: `Flux pulls the artifact from this registry and publishes it for other objects to read. ${UNCHECKED_SCHEMA}`,
  references: (resource, all = []) => secretLinks(all, resource),
})

const bucketKind = defineKind({
  apiVersion: `${SOURCE}/v1`,
  kind: 'Bucket',
  summary: 'Points Flux at an object storage bucket.',
  explanation: `Flux fetches the bucket contents at its interval and publishes them as an artifact. ${UNCHECKED_SCHEMA}`,
  references: (resource, all = []) => secretLinks(all, resource),
})

const helmChartKind = defineKind({
  apiVersion: `${SOURCE}/v1`,
  kind: 'HelmChart',
  summary: 'Builds a chart from a source for HelmReleases.',
  explanation: `Flux fetches the chart from its source and publishes the packaged chart. ${UNCHECKED_SCHEMA}`,
  references: (resource, all = []) => linkRef(all, 'spec.sourceRef', resource.spec.sourceRef, resource.namespace, 'reads from', SOURCE_GROUP),
})

export const fluxKinds: ReadonlyArray<readonly [string, ResourceKindModule]> = [
  kustomizationKind, helmReleaseKind, gitRepositoryKind, helmRepositoryKind, ociRepositoryKind, bucketKind, helmChartKind,
].map(entry)
