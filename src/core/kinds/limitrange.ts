// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from './shared'
import { namespaceReferences } from './references'

export const limitrangeKind = defineKind({
  apiVersion: 'v1',
  kind: 'LimitRange',
  summary: "Namespace default, minimum, and maximum resource constraints.",
  explanation: "LimitRange values are declarations, not observed container resources.",
  schema: 'limitrange-v1.json',
  references: namespaceReferences,
})
