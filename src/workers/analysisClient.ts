// SPDX-License-Identifier: AGPL-3.0-only
import type { AnalysisResult, Diagnostic, ManifestSource } from '../core'

interface PendingJob {
  id: number
  reject: (error: unknown) => void
  /** The analysis has arrived, and only the schema results are still to come. */
  analysed: boolean
}

export class AnalysisWorkerClient {
  private worker: Worker | null = null
  private pending: PendingJob | null = null
  private sequence = 0

  cancel(): void {
    if (!this.pending) return
    const { reject, analysed } = this.pending
    this.pending = null
    reject(new DOMException('Analysis superseded', 'AbortError'))
    // A worker that is only waiting for schemas can take the next job, and keeps what it has loaded.
    if (analysed) return
    this.worker?.terminate()
    this.worker = null
  }

  dispose(): void {
    this.cancel()
    this.worker?.terminate()
    this.worker = null
  }

  /** Hands over the analysis as soon as it is ready. The promise resolves with the schema results, which can take longer. */
  analyze(
    files: ManifestSource[],
    previousAnalysis: AnalysisResult | undefined,
    includeSchemas: boolean,
    onAnalysis: (analysis: AnalysisResult) => void,
  ): Promise<Diagnostic[]> {
    this.cancel()
    const id = ++this.sequence
    if (!this.worker) {
      this.worker = new Worker(new URL('./analysis.worker.ts', import.meta.url), { type: 'module' })
    }
    const worker = this.worker
    return new Promise<Diagnostic[]>((resolve, reject) => {
      const job: PendingJob = { id, reject, analysed: false }
      this.pending = job
      worker.onmessage = (event: MessageEvent) => {
        if (event.data.id !== id || this.pending !== job) return
        if (event.data.analysis) {
          job.analysed = true
          onAnalysis(event.data.analysis)
          return
        }
        this.pending = null
        if (event.data.error) reject(new Error(event.data.error))
        else resolve(event.data.schemaDiagnostics)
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
