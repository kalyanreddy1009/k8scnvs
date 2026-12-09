// SPDX-License-Identifier: AGPL-3.0-only
export interface RenderVirtualFile {
  path: string
  source: string
}

export interface HelmRenderOptions {
  root: string
  releaseName: string
  namespace: string
  kubeVersion: string
  apiVersions: string[]
  valuesFiles: string[]
}

export interface KustomizeRenderOptions {
  root: string
}

export interface RenderWarning {
  code: string
  message: string
}

export interface RenderedDocument {
  fileName: string
  source: string
}

export interface RenderProvenance {
  tool: 'helm' | 'kustomize'
  version: string
  rendered: true
}

export interface RenderResult {
  jobId: string
  status: 'complete'
  documents: RenderedDocument[]
  warnings: RenderWarning[]
  provenance: RenderProvenance
}

interface RenderInputBase {
  jobId?: string
  files: RenderVirtualFile[]
}

export type RenderInput = RenderInputBase & (
  | { helm: HelmRenderOptions; kustomize?: never }
  | { kustomize: KustomizeRenderOptions; helm?: never }
)

export class HelperError extends Error {
  readonly code: string
  readonly retryable: boolean

  constructor(code: string, message: string, retryable: boolean) {
    super(message)
    this.name = 'HelperError'
    this.code = code
    this.retryable = retryable
  }
}
