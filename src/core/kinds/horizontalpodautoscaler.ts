import { defineKind } from './shared'

export const horizontalpodautoscalerKind = defineKind({
  apiVersion: 'autoscaling/v2',
  kind: 'HorizontalPodAutoscaler',
  summary: "Scale target reference and replica limits.",
  explanation: "HPA targets come from scaleTargetRef; no current metric or scaling decision is observed.",
  schema: 'horizontalpodautoscaler-autoscaling-v2.json',
})
