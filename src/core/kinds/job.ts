import { defineKind } from './shared'

export const jobKind = defineKind({
  apiVersion: 'batch/v1',
  kind: 'Job',
  summary: "Expected Pods from completions and parallelism.",
  explanation: "Job expansion uses declared completion settings and does not infer success or running state.",
  schema: 'job-batch-v1.json',
})
