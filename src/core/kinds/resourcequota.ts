// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from './shared'
import { namespaceReferences } from './references'

export const resourcequotaKind = defineKind({
  apiVersion: 'v1',
  kind: 'ResourceQuota',
  summary: "Namespace resource quotas and scopes.",
  explanation: "Quota declarations constrain resource usage but do not report current consumption.",
  schema: 'resourcequota-v1.json',
  references: namespaceReferences,
})
