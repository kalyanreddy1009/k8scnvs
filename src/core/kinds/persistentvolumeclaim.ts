// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from './shared'
import { persistentVolumeClaimReferences } from './references'

export const persistentvolumeclaimKind = defineKind({
  apiVersion: 'v1',
  kind: 'PersistentVolumeClaim',
  summary: "Requested storage, access modes, and optional volumeName binding.",
  explanation: "PVC references and expected claims do not prove a bound PersistentVolume.",
  schema: 'persistentvolumeclaim-v1.json',
  references: persistentVolumeClaimReferences,
})
