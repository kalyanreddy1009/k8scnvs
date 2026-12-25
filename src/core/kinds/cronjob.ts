// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from './shared'
import { cronJobReferences } from './references'

export const cronjobKind = defineKind({
  apiVersion: 'batch/v1',
  kind: 'CronJob',
  summary: "Schedule, job template, and suspend state.",
  explanation: "CronJob scheduling is declarative; no current Job or Pod is invented from a schedule.",
  schema: 'cronjob-batch-v1.json',
  references: cronJobReferences,
})
