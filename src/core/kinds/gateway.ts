// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from './shared'

export const gatewayKind = defineKind({
  apiVersion: 'gateway.networking.k8s.io/v1',
  kind: 'Gateway',
  summary: "Gateway listeners and infrastructure.",
  explanation: "Gateway API has no bundled schema here; declared listeners are not live load balancers.",
})
