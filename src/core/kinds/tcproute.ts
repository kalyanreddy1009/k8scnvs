// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from './shared'
import { gatewayRouteReferences } from './references'

export const tcprouteKind = defineKind({
  apiVersion: 'gateway.networking.k8s.io/v1alpha2',
  kind: 'TCPRoute',
  summary: "Gateway parent and TCP backend Service references.",
  explanation: "TCPRoute relationships follow explicit parent and backend fields.",
  references: gatewayRouteReferences,
})
