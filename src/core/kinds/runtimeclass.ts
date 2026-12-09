// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from './shared'

export const runtimeclassKind = defineKind({
  apiVersion: 'node.k8s.io/v1',
  kind: 'RuntimeClass',
  summary: "Container runtime handler and scheduling.",
  explanation: "RuntimeClass references follow runtimeClassName and do not inspect runtime state.",
  schema: 'runtimeclass-node-v1.json',
})
