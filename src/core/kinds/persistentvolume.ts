// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from './shared'
import { persistentVolumeReferences } from './references'

export const persistentvolumeKind = defineKind({
  apiVersion: 'v1',
  kind: 'PersistentVolume',
  summary: "Capacity, access modes, reclaim policy, and storage source.",
  explanation: "PersistentVolume structure is declared only; no binding or attachment is observed.",
  schema: 'persistentvolume-v1.json',
  references: persistentVolumeReferences,
})
