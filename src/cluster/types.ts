export interface ClusterContext {
  name: string
  cluster: string
  namespace: string
}

export interface ObservedResource {
  id: string
  apiVersion: string
  kind: string
  name: string
  namespace: string
  uid: string
  resourceVersion: string
  generation: number
  observedAt: string
  source: 'cluster'
  context: string
  raw: Record<string, unknown>
}

export interface ClusterWarning {
  code: string
  message: string
}

export interface ClusterSnapshotProvenance {
  context: string
  serverVersion: string
  observedAt: string
  collectionStartedAt: string
  collectionCompletedAt: string
}

export interface ClusterSnapshot {
  jobId: string
  status: 'complete'
  resources: ObservedResource[]
  warnings: ClusterWarning[]
  provenance: ClusterSnapshotProvenance
}

export interface ClusterSnapshotInput {
  jobId?: string
  kubeconfig: string
  context: string
  namespace?: string
}

export class ClusterError extends Error {
  readonly code: string
  readonly retryable: boolean

  constructor(code: string, message: string, retryable: boolean) {
    super(message)
    this.name = 'ClusterError'
    this.code = code
    this.retryable = retryable
  }
}
