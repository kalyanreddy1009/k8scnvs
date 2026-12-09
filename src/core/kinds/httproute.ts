// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from './shared'
import { gatewayRouteReferences } from './references'

export const httprouteKind = defineKind({
  apiVersion: 'gateway.networking.k8s.io/v1',
  kind: 'HTTPRoute',
  summary: "Gateway parent and HTTP backend Service references.",
  explanation: "HTTPRoute edges follow parentRefs and backendRefs only.",
  references: gatewayRouteReferences,
})
