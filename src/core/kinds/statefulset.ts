// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from './shared'
import { statefulSetReplicaExpansion } from './expansion'
import { statefulSetReferences } from './references'

export const statefulsetKind = defineKind({
  apiVersion: 'apps/v1',
  kind: 'StatefulSet',
  summary: "Ordered Pod ordinals and volumeClaimTemplates.",
  explanation: "StatefulSet ordinals and claims are expected declarations, not observed stable network identities.",
  schema: 'statefulset-apps-v1.json',
  expand: statefulSetReplicaExpansion,
  references: statefulSetReferences,
})
