// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from './shared'

export const serviceKind = defineKind({
  apiVersion: 'v1',
  kind: 'Service',
  summary: "Selectors, ports, selectorless services, and ExternalName.",
  explanation: "Service edges match labels only and never prove endpoints, DNS, or traffic.",
  schema: 'service-v1.json',
})
