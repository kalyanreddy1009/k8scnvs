// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from './shared'
import { podTemplateReferences } from './references'

export const deploymentKind = defineKind({
  apiVersion: 'apps/v1',
  kind: 'Deployment',
  summary: "Expected ReplicaSet and ordered Pods from replicas and the Pod template.",
  explanation: "Deployment expansion is expected controller behavior derived from replicas, never rollout status.",
  schema: 'deployment-apps-v1.json',
  references: podTemplateReferences,
})
