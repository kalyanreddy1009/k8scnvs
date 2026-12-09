// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from './shared'
import { pdbReferences } from './references'

export const poddisruptionbudgetKind = defineKind({
  apiVersion: 'policy/v1',
  kind: 'PodDisruptionBudget',
  summary: "Availability budget and optional Pod selector.",
  explanation: "PDB availability is declarative and does not report disruptions.",
  schema: 'poddisruptionbudget-policy-v1.json',
  references: pdbReferences,
})
