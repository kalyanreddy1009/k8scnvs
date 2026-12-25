// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from './shared'
import { daemonSetExpansion } from './expansion'
import { podTemplateReferences } from './references'

export const daemonsetKind = defineKind({
  apiVersion: 'apps/v1',
  kind: 'DaemonSet',
  summary: "Node-aware expected Pods without an invented count.",
  explanation: "DaemonSet Pods are derived only from declared eligible Nodes and scheduling rules.",
  schema: 'daemonset-apps-v1.json',
  expand: daemonSetExpansion,
  references: podTemplateReferences,
})
