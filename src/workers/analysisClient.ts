// SPDX-License-Identifier: AGPL-3.0-only
import type { AnalysisResult, Diagnostic, ManifestSource } from '../core'

export interface AnalysisWorkerResult {
  analysis: AnalysisResult
  schemaDiagnostics: Diagnostic[]
}

interface PendingJob {
  id: number
  reject: (error: unknown) => void
}

export class AnalysisWorkerClient {
  private worker: Worker | null = null
  private pending: PendingJob | null = null
  private sequence = 0

  cancel(): void {
    if (!this.pending) return
    this.pending.reject(new DOMException('Analysis superseded', 'AbortError'))
    this.pending = null
    this.worker?.terminate()
    this.worker = null
  }

  dispose(): void {
    this.cancel()
    this.worker?.terminate()
    this.worker = null
  }

  analyze(
    files: ManifestSource[],
    previousAnalysis: AnalysisResult | undefined,
    includeSchemas: boolean,
  ): Promise<AnalysisWorkerResult> {
    this.cancel()
    const id = ++this.sequence
    if (!this.worker) {
      this.worker = new Worker(new URL('./analysis.worker.ts', import.meta.url), { type: 'module' })
    }
    const worker = this.worker
    return new Promise<AnalysisWorkerResult>((resolve, reject) => {
      this.pending = { id, reject }
      worker.onmessage = (event: MessageEvent) => {
        if (event.data.id !== id) return
        if (event.data.error) reject(new Error(event.data.error))
        else resolve({ analysis: event.data.analysis, schemaDiagnostics: event.data.schemaDiagnostics })
        if (this.pending?.id === id) this.pending = null
      }
      worker.onerror = (event) => {
        event.preventDefault()
        reject(new Error('Analysis worker failed.'))
        if (this.pending?.id === id) this.pending = null
        if (this.worker === worker) this.worker = null
        worker.terminate()
      }
      worker.postMessage({ id, files, previousAnalysis, includeSchemas })
    })
  }
}
