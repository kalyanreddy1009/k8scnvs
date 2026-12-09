// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from './shared'
import { endpointSliceReferences } from './references'

export const endpointsliceKind = defineKind({
  apiVersion: 'discovery.k8s.io/v1',
  kind: 'EndpointSlice',
  summary: "Declared endpoint addresses, ports, and conditions.",
  explanation: "EndpointSlice content is declared configuration and never treated as observed readiness.",
  schema: 'endpointslice-discovery-v1.json',
  references: endpointSliceReferences,
})
