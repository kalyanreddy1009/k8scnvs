// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from './shared'
import { jobExpansion } from './expansion'
import { podTemplateReferences } from './references'

export const jobKind = defineKind({
  apiVersion: 'batch/v1',
  kind: 'Job',
  summary: "Expected Pods from completions and parallelism.",
  explanation: "Job expansion uses declared completion settings and does not infer success or running state.",
  schema: 'job-batch-v1.json',
  expand: jobExpansion,
  references: podTemplateReferences,
})
