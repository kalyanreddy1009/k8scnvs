// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from './shared'

export const secretKind = defineKind({
  apiVersion: 'v1',
  kind: 'Secret',
  summary: "Redacted Secret data and explicit volume/environment references.",
  explanation: "Secret values are always redacted outside source editing/download; references use names only.",
  schema: 'secret-v1.json',
})
