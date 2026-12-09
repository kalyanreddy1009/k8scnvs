// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from './shared'

export const nodeKind = defineKind({
  apiVersion: 'v1',
  kind: 'Node',
  summary: "Node labels, taints, capacity, and scheduling constraints.",
  explanation: "Declared Nodes support static scheduling eligibility only; no kubelet health is observed.",
  schema: 'node-v1.json',
})
