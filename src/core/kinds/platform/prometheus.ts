// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from '../shared'
import { isEmptyLabelSelector, isRecord } from '../../model'
import { UNCHECKED_SCHEMA, entry, findByLabels, linkRef, linkSelected, records, selectorFrom } from './lookup'
import type { NormalizedResource } from '../../model'
import type { ResourceKindModule, ResourceReference } from '../shared'

const MONITORING = 'monitoring.coreos.com'

/** ServiceMonitor and PodMonitor: `any` means every namespace, `matchNames` those namespaces, and nothing means their own. */
function scrapeNamespaces(value: unknown, own: string): string[] | 'all' {
  if (!isRecord(value)) return [own]
  if (value.any === true) return 'all'
  if (Array.isArray(value.matchNames)) return value.matchNames.filter((name): name is string => typeof name === 'string')
  return [own]
}

/** Prometheus namespace selectors: nothing means their own namespace, `{}` every namespace, otherwise the labelled Namespaces. An invalid selector picks none. */
function prometheusNamespaces(value: unknown, own: string, all: readonly NormalizedResource[]): string[] | 'all' {
  if (value === undefined || value === null) return [own]
  const selector = selectorFrom(value)
  if (!selector) return []
  if (isEmptyLabelSelector(selector)) return 'all'
  return findByLabels(all, '', 'Namespace', selector, 'all').map((namespace) => namespace.name)
}

/** Every namespace that holds a resource in this project. */
function projectNamespaces(all: readonly NormalizedResource[]): string[] {
  return [...new Set(all.map((resource) => resource.namespace).filter((namespace) => namespace !== ''))]
}

/** PodMonitor selects Pods, so each namespace gets one unnamed Pod selector that may match nothing. */
function podLinks(all: readonly NormalizedResource[], resource: NormalizedResource): ResourceReference[] {
  const selector = selectorFrom(resource.spec.selector)
  if (!selector) return []
  const scraped = scrapeNamespaces(resource.spec.namespaceSelector, resource.namespace)
  const namespaces = scraped === 'all' ? projectNamespaces(all) : scraped
  return namespaces.map((namespace): ResourceReference => ({
    path: 'spec.selector',
    target: { apiVersion: 'v1', kind: 'Pod', namespace, name: '' },
    type: 'selector',
    selector,
    optional: true,
    label: 'monitors',
  }))
}

const serviceMonitorKind = defineKind({
  apiVersion: `${MONITORING}/v1`,
  kind: 'ServiceMonitor',
  summary: 'Tells Prometheus which Services to scrape.',
  explanation: `Prometheus Operator scrapes the Services that match its selector in the namespaces it names. ${UNCHECKED_SCHEMA}`,
  references: (resource, all = []) => linkSelected(
    all, 'spec.selector', '', 'Service', resource.spec.selector,
    scrapeNamespaces(resource.spec.namespaceSelector, resource.namespace), 'monitors',
  ),
})

const podMonitorKind = defineKind({
  apiVersion: `${MONITORING}/v1`,
  kind: 'PodMonitor',
  summary: 'Tells Prometheus which Pods to scrape.',
  explanation: `Prometheus Operator scrapes the Pods that match its selector in the namespaces it names. ${UNCHECKED_SCHEMA}`,
  references: (resource, all = []) => podLinks(all, resource),
})

const prometheusKind = defineKind({
  apiVersion: `${MONITORING}/v1`,
  kind: 'Prometheus',
  summary: 'Runs Prometheus and chooses the monitors it collects from.',
  explanation: `Prometheus Operator collects from the ServiceMonitors and PodMonitors it selects and alerts through Alertmanager. ${UNCHECKED_SCHEMA}`,
  references: (resource, all = []) => {
    const spec = resource.spec
    const alerting = isRecord(spec.alerting) ? spec.alerting : {}
    return [
      ...linkSelected(all, 'spec.serviceMonitorSelector', MONITORING, 'ServiceMonitor', spec.serviceMonitorSelector,
        prometheusNamespaces(spec.serviceMonitorNamespaceSelector, resource.namespace, all), 'collects from'),
      ...linkSelected(all, 'spec.podMonitorSelector', MONITORING, 'PodMonitor', spec.podMonitorSelector,
        prometheusNamespaces(spec.podMonitorNamespaceSelector, resource.namespace, all), 'collects from'),
      ...records(alerting.alertmanagers).flatMap((manager) =>
        linkRef(all, 'spec.alerting.alertmanagers[]', manager, resource.namespace, 'alerts through', { kind: 'Service', group: '' })),
    ]
  },
})

export const prometheusKinds: ReadonlyArray<readonly [string, ResourceKindModule]> = [
  serviceMonitorKind, podMonitorKind, prometheusKind,
].map(entry)
