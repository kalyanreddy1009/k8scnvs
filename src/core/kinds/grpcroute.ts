// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from './shared'
import { gatewayRouteReferences } from './references'

export const grpcrouteKind = defineKind({
  apiVersion: 'gateway.networking.k8s.io/v1',
  kind: 'GRPCRoute',
  summary: "Gateway parent and gRPC backend Service references.",
  explanation: "GRPCRoute relationships follow explicit parent and backend fields.",
  references: gatewayRouteReferences,
})
