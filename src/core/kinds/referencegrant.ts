// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from './shared'

export const referencegrantKind = defineKind({
  apiVersion: 'gateway.networking.k8s.io/v1beta1',
  kind: 'ReferenceGrant',
  summary: "Cross-namespace reference permissions.",
  explanation: "ReferenceGrant describes allowed references but does not create live traffic.",
})
