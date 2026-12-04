import { defineKind } from './shared'

export const resourcequotaKind = defineKind({
  apiVersion: 'v1',
  kind: 'ResourceQuota',
  summary: "Namespace resource quotas and scopes.",
  explanation: "Quota declarations constrain resource usage but do not report current consumption.",
  schema: 'resourcequota-v1.json',
})
