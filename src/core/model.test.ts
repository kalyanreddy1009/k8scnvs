// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { categoryForKind, isEmptyLabelSelector, resourceScope } from './model'
import type { LabelSelector } from './model'

describe('categoryForKind', () => {
  it.each([
    ['Deployment', 'apps/v1', 'workload'],
    ['Service', 'v1', 'network'],
    ['Application', 'argoproj.io/v1alpha1', 'infrastructure'],
    ['Cluster', 'cluster.x-k8s.io/v1beta1', 'infrastructure'],
    ['Machine', 'machines.cluster.x-k8s.io/v1beta1', 'infrastructure'],
    ['Bundle', 'fleet.cattle.io/v1alpha1', 'infrastructure'],
    ['VirtualService', 'networking.istio.io/v1', 'network'],
    ['IngressRoute', 'traefik.io/v1alpha1', 'network'],
    ['Service', 'serving.knative.dev/v1', 'workload'],
    ['ScaledObject', 'keda.sh/v1alpha1', 'workload'],
    ['ServiceMonitor', 'monitoring.coreos.com/v1', 'configuration'],
    ['Certificate', 'cert-manager.io/v1', 'security'],
    ['Certificate', 'acme.cert-manager.io/v1', 'security'],
    ['Policy', 'kyverno.io/v1', 'security'],
    ['Backup', 'velero.io/v1', 'storage'],
    ['Volume', 'longhorn.io/v1beta2', 'storage'],
    ['Widget', 'example.com/v1', 'unknown'],
  ])('categorizes %s of %s as %s', (kind, apiVersion, expected) => {
    expect(categoryForKind(kind, apiVersion)).toBe(expected)
  })

  it('keeps the built-in table when no apiVersion is given', () => {
    expect(categoryForKind('Pod')).toBe('workload')
    expect(categoryForKind('Application')).toBe('unknown')
  })
})

describe('resourceScope for platform kinds', () => {
  it.each([
    ['fleet.cattle.io/v1alpha1', 'GitRepo'],
    ['argoproj.io/v1alpha1', 'Application'],
    ['source.toolkit.fluxcd.io/v1', 'OCIRepository'],
    ['networking.istio.io/v1', 'VirtualService'],
    ['monitoring.coreos.com/v1', 'Prometheus'],
    ['cert-manager.io/v1', 'Certificate'],
    ['keda.sh/v1alpha1', 'ScaledObject'],
    ['external-secrets.io/v1', 'SecretStore'],
  ])('treats %s %s as namespaced', (apiVersion, kind) => {
    expect(resourceScope(apiVersion, kind)).toBe('namespaced')
  })

  it.each([
    ['cert-manager.io/v1', 'ClusterIssuer'],
    ['external-secrets.io/v1', 'ClusterSecretStore'],
  ])('treats %s %s as cluster-scoped', (apiVersion, kind) => {
    expect(resourceScope(apiVersion, kind)).toBe('cluster')
  })
})

describe('isEmptyLabelSelector', () => {
  it.each([
    ['an empty object', {}],
    ['null labels and expressions', { matchLabels: null, matchExpressions: null }],
    ['empty labels and no expressions', { matchLabels: {} }],
    ['an empty expression list', { matchExpressions: [] }],
  ])('is true for %s', (_label, selector) => {
    expect(isEmptyLabelSelector(selector as LabelSelector)).toBe(true)
  })

  it.each([
    ['a boolean matchLabels value', { matchLabels: { x: true } }],
    ['a non-empty matchLabels', { matchLabels: { app: 'web' } }],
    ['a non-empty expression list', { matchExpressions: [{ key: 'a', operator: 'Exists' }] }],
    ['a matchExpressions that is not an array', { matchExpressions: 'x' }],
  ])('is false for %s', (_label, selector) => {
    expect(isEmptyLabelSelector(selector as LabelSelector)).toBe(false)
  })
})
