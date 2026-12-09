// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from './shared'
import { roleBindingReferences } from './references'

export const rolebindingKind = defineKind({
  apiVersion: 'rbac.authorization.k8s.io/v1',
  kind: 'RoleBinding',
  summary: "Role reference and ServiceAccount subjects.",
  explanation: "RoleBinding edges follow roleRef and subjects without inventing User or Group resources.",
  schema: 'rolebinding-rbac-v1.json',
  references: roleBindingReferences,
})
