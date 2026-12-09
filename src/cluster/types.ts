// SPDX-License-Identifier: AGPL-3.0-only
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
  resourceVersions: Record<string, string>
}

export interface ClusterSnapshot {
  jobId: string
  status: 'complete'
  resources: ObservedResource[]
  warnings: ClusterWarning[]
  provenance: ClusterSnapshotProvenance
}

export interface CloudExecPlan {
  provider: 'gke' | 'eks'
  context: string
  server: string
  resolvedCommand: string
  args: string[]
}

export interface CloudExecPreparation {
  contexts: ClusterContext[]
  plans: CloudExecPlan[]
}

export interface ClusterSnapshotInput {
  jobId?: string
  kubeconfig: string
  context: string
  namespace?: string
  cloudExecConfirmation?: CloudExecPlan
}

export interface ClusterWatchInput extends ClusterSnapshotInput {
  resourceVersions: Record<string, string>
}

interface ClusterWatchEventBase {
  jobId: string
  observedAt: string
  gvr?: string
  resourceVersion?: string
}

export interface ClusterWatchResourceEvent extends ClusterWatchEventBase {
  type: 'ADDED' | 'MODIFIED' | 'DELETED'
  gvr: string
  resourceVersion: string
  resource: ObservedResource
}

export interface ClusterWatchBookmarkEvent extends ClusterWatchEventBase {
  type: 'BOOKMARK'
  gvr: string
  resourceVersion: string
}

export interface ClusterWatchRelistEvent extends ClusterWatchEventBase {
  type: 'RELIST'
  gvr: string
  resourceVersion: string
  chunk: number
  complete: boolean
  resources: ObservedResource[]
}

export interface ClusterWatchReconnectEvent extends ClusterWatchEventBase {
  type: 'RECONNECT'
  gvr: string
  resourceVersion: string
  status: string
}

export interface ClusterWatchErrorEvent extends ClusterWatchEventBase {
  type: 'ERROR'
  error: {
    code: string
    message: string
    retryable: boolean
  }
}

export type ClusterWatchEvent =
  | ClusterWatchResourceEvent
  | ClusterWatchBookmarkEvent
  | ClusterWatchRelistEvent
  | ClusterWatchReconnectEvent
  | ClusterWatchErrorEvent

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
