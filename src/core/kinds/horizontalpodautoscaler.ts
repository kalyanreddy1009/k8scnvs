// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from './shared'
import { hpaReferences } from './references'

export const horizontalpodautoscalerKind = defineKind({
  apiVersion: 'autoscaling/v2',
  kind: 'HorizontalPodAutoscaler',
  summary: "Scale target reference and replica limits.",
  explanation: "HPA targets come from scaleTargetRef; no current metric or scaling decision is observed.",
  schema: 'horizontalpodautoscaler-autoscaling-v2.json',
  references: hpaReferences,
})
