import { defineKind } from './shared'

export const httprouteKind = defineKind({
  apiVersion: 'gateway.networking.k8s.io/v1',
  kind: 'HTTPRoute',
  summary: "Gateway parent and HTTP backend Service references.",
  explanation: "HTTPRoute edges follow parentRefs and backendRefs only.",
})
