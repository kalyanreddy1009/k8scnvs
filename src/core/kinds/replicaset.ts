import { defineKind } from './shared'

export const replicasetKind = defineKind({
  apiVersion: 'apps/v1',
  kind: 'ReplicaSet',
  summary: "Expected Pods from replicas and the Pod template.",
  explanation: "Declared ReplicaSets can expand expected Pods without implying observed ownership.",
  schema: 'replicaset-apps-v1.json',
})
