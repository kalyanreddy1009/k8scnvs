// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from './shared'
import { ingressReferences } from './references'

export const ingressKind = defineKind({
  apiVersion: 'networking.k8s.io/v1',
  kind: 'Ingress',
  summary: "Default and rule-based Service backends.",
  explanation: "Ingress relationships follow declared Service backends only; no load balancer is observed.",
  schema: 'ingress-networking-v1.json',
  references: ingressReferences,
})
