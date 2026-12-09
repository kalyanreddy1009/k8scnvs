// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from './shared'
import { podReferences, podSchedulingReferences } from './references'

export const podKind = defineKind({
  apiVersion: 'v1',
  kind: 'Pod',
  summary: "Containers, images, ports, volumes, service accounts, scheduling, and security contexts.",
  explanation: "Declared Pod containers and references are read from spec; no scheduling or readiness is observed.",
  schema: 'pod-v1.json',
  references: (resource, allResources) => [
    ...podReferences(resource),
    ...podSchedulingReferences(resource, allResources ?? [resource]),
  ],
})
