// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from './shared'

export const roleKind = defineKind({
  apiVersion: 'rbac.authorization.k8s.io/v1',
  kind: 'Role',
  summary: "Namespaced RBAC policy rules.",
  explanation: "Role rules are declarations and are not evaluated as live authorization.",
  schema: 'role-rbac-v1.json',
})
