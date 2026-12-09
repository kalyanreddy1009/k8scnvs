// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from './shared'
import { gatewayRouteReferences } from './references'

export const tlsrouteKind = defineKind({
  apiVersion: 'gateway.networking.k8s.io/v1alpha2',
  kind: 'TLSRoute',
  summary: "Gateway parent and TLS backend Service references.",
  explanation: "TLSRoute relationships follow explicit parent and backend fields.",
  references: gatewayRouteReferences,
})
