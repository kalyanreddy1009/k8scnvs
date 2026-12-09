// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from './shared'

export const clusterroleKind = defineKind({
  apiVersion: 'rbac.authorization.k8s.io/v1',
  kind: 'ClusterRole',
  summary: "Cluster-scoped RBAC policy rules.",
  explanation: "ClusterRole is cluster-scoped and never treated as namespaced.",
  schema: 'clusterrole-rbac-v1.json',
})
