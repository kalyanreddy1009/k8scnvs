// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from './shared'

export const priorityclassKind = defineKind({
  apiVersion: 'scheduling.k8s.io/v1',
  kind: 'PriorityClass',
  summary: "Workload priority declarations.",
  explanation: "PriorityClass links follow priorityClassName and do not infer preemption.",
  schema: 'priorityclass-scheduling-v1.json',
})
