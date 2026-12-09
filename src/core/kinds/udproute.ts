// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from './shared'
import { gatewayRouteReferences } from './references'

export const udprouteKind = defineKind({
  apiVersion: 'gateway.networking.k8s.io/v1alpha2',
  kind: 'UDPRoute',
  summary: "Gateway parent and UDP backend Service references.",
  explanation: "UDPRoute relationships follow explicit parent and backend fields.",
  references: gatewayRouteReferences,
})
