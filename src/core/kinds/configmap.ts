// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from './shared'

export const configmapKind = defineKind({
  apiVersion: 'v1',
  kind: 'ConfigMap',
  summary: "Configuration data used directly or through volume/environment references.",
  explanation: "ConfigMap relationships come from explicit Pod fields and preserve declared values.",
  schema: 'configmap-v1.json',
})
