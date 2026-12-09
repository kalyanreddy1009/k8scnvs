// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from './shared'

export const namespaceKind = defineKind({
  apiVersion: 'v1',
  kind: 'Namespace',
  summary: "Namespace metadata and boundaries.",
  explanation: "Namespace is a cluster-scoped boundary, not a source of observed status.",
  schema: 'namespace-v1.json',
})
