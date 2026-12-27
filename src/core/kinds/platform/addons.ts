// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from '../shared'
import { UNCHECKED_SCHEMA, entry, linkNamed, linkRef } from './lookup'
import { isRecord } from '../../model'
import type { NormalizedResource } from '../../model'
import type { ResourceKindModule, ResourceReference } from '../shared'

const CERT = 'cert-manager.io'
const KEDA = 'keda.sh'
const EXTERNAL_SECRETS = 'external-secrets.io'

/**
 * A reference to a namespaced kind or its cluster-wide twin. The kind decides the scope, and it
 * defaults to the namespaced kind. Any other kind names nothing this module knows.
 */
function scopedLinks(
  all: readonly NormalizedResource[],
  path: string,
  ref: unknown,
  namespace: string,
  label: string,
  group: string,
  namespacedKind: string,
  clusterKind: string,
): ResourceReference[] {
  if (!isRecord(ref)) return []
  if (ref.kind === clusterKind) return linkNamed(all, path, group, clusterKind, '', ref.name, label)
  if (ref.kind === undefined || ref.kind === namespacedKind) return linkNamed(all, path, group, namespacedKind, namespace, ref.name, label)
  return []
}

const certificateKind = defineKind({
  apiVersion: `${CERT}/v1`,
  kind: 'Certificate',
  summary: 'Asks cert-manager for a certificate and stores it in a Secret.',
  explanation: `cert-manager requests the certificate from its issuer and keeps it in the Secret. ${UNCHECKED_SCHEMA}`,
  references: (resource, all = []) => [
    ...scopedLinks(all, 'spec.issuerRef', resource.spec.issuerRef, resource.namespace, 'signed by', CERT, 'Issuer', 'ClusterIssuer'),
    ...linkNamed(all, 'spec.secretName', '', 'Secret', resource.namespace, resource.spec.secretName, 'stored in'),
  ],
})

const issuerKind = defineKind({
  apiVersion: `${CERT}/v1`,
  kind: 'Issuer',
  summary: 'Signs certificates for its own namespace.',
  explanation: `cert-manager uses this issuer to sign the Certificates that name it. ${UNCHECKED_SCHEMA}`,
})

const clusterIssuerKind = defineKind({
  apiVersion: `${CERT}/v1`,
  kind: 'ClusterIssuer',
  summary: 'Signs certificates for any namespace.',
  explanation: `cert-manager uses this issuer to sign Certificates in any namespace. ${UNCHECKED_SCHEMA}`,
})

const scaledObjectKind = defineKind({
  apiVersion: `${KEDA}/v1alpha1`,
  kind: 'ScaledObject',
  summary: 'Scales a workload from event sources.',
  explanation: `KEDA scales its target between the replica bounds from the triggers it declares. ${UNCHECKED_SCHEMA}`,
  references: (resource, all = []) => linkRef(all, 'spec.scaleTargetRef', resource.spec.scaleTargetRef, resource.namespace, 'scales', {
    kind: 'Deployment',
    group: 'apps',
  }),
})

const externalSecretKind = defineKind({
  apiVersion: `${EXTERNAL_SECRETS}/v1`,
  kind: 'ExternalSecret',
  summary: 'Copies values from an external store into a Kubernetes Secret.',
  explanation: `External Secrets Operator reads the named values from its store and writes them into a Secret. ${UNCHECKED_SCHEMA}`,
  references: (resource, all = []) => scopedLinks(all, 'spec.secretStoreRef', resource.spec.secretStoreRef, resource.namespace,
    'reads from', EXTERNAL_SECRETS, 'SecretStore', 'ClusterSecretStore'),
})

const secretStoreKind = defineKind({
  apiVersion: `${EXTERNAL_SECRETS}/v1`,
  kind: 'SecretStore',
  summary: 'Connects to an external secret provider for its own namespace.',
  explanation: `External Secrets Operator reads from this provider for ExternalSecrets in its namespace. ${UNCHECKED_SCHEMA}`,
})

const clusterSecretStoreKind = defineKind({
  apiVersion: `${EXTERNAL_SECRETS}/v1`,
  kind: 'ClusterSecretStore',
  summary: 'Connects to an external secret provider for any namespace.',
  explanation: `External Secrets Operator reads from this provider for ExternalSecrets in any namespace. ${UNCHECKED_SCHEMA}`,
})

export const addonKinds: ReadonlyArray<readonly [string, ResourceKindModule]> = [
  certificateKind, issuerKind, clusterIssuerKind, scaledObjectKind, externalSecretKind, secretStoreKind, clusterSecretStoreKind,
].map(entry)
