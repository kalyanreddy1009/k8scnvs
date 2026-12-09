// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from './shared'

export const storageclassKind = defineKind({
  apiVersion: 'storage.k8s.io/v1',
  kind: 'StorageClass',
  summary: "Provisioner, parameters, and reclaim behavior.",
  explanation: "StorageClass configuration is descriptive and does not provision storage.",
  schema: 'storageclass-storage-v1.json',
})
