import { defineKind } from './shared'

export const limitrangeKind = defineKind({
  apiVersion: 'v1',
  kind: 'LimitRange',
  summary: "Namespace default, minimum, and maximum resource constraints.",
  explanation: "LimitRange values are declarations, not observed container resources.",
  schema: 'limitrange-v1.json',
})
