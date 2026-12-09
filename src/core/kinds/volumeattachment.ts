// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from './shared'
import { volumeAttachmentReferences } from './references'

export const volumeattachmentKind = defineKind({
  apiVersion: 'storage.k8s.io/v1',
  kind: 'VolumeAttachment',
  summary: "Attacher, Node, and PersistentVolume references.",
  explanation: "VolumeAttachment links are explicit references, not observed mount state.",
  schema: 'volumeattachment-storage-v1.json',
  references: volumeAttachmentReferences,
})
