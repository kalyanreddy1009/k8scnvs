// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from './shared'
import { serviceAccountReferences } from './references'

export const serviceaccountKind = defineKind({
  apiVersion: 'v1',
  kind: 'ServiceAccount',
  summary: "Pod identity, image pull secrets, and automount settings.",
  explanation: "ServiceAccount relationships follow explicit Pod fields; Secret values stay redacted.",
  schema: 'serviceaccount-v1.json',
  references: serviceAccountReferences,
})
