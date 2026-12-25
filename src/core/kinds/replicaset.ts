// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from './shared'
import { replicaExpansion } from './expansion'
import { podTemplateReferences } from './references'

export const replicasetKind = defineKind({
  apiVersion: 'apps/v1',
  kind: 'ReplicaSet',
  summary: "Expected Pods from replicas and the Pod template.",
  explanation: "Declared ReplicaSets can expand expected Pods without implying observed ownership.",
  schema: 'replicaset-apps-v1.json',
  expand: replicaExpansion,
  references: podTemplateReferences,
})
