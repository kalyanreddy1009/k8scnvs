// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from './shared'
import { clusterRoleBindingReferences } from './references'

export const clusterrolebindingKind = defineKind({
  apiVersion: 'rbac.authorization.k8s.io/v1',
  kind: 'ClusterRoleBinding',
  summary: "ClusterRole reference and ServiceAccount subjects.",
  explanation: "ClusterRoleBinding links are explicit and do not imply live permissions.",
  schema: 'clusterrolebinding-rbac-v1.json',
  references: clusterRoleBindingReferences,
})
