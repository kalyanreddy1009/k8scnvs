// SPDX-License-Identifier: AGPL-3.0-only
import type { AnalysisResult, Diagnostic, ManifestSource } from '../core'

/**
 * A ready worker that has not reported a started job within this time is stuck in one long file.
 * Long enough for one large step, so the parsed files it remembers are kept; short enough to
 * recover from one extreme file.
 */
export const BUSY_LIMIT_MS = 5000

interface PendingJob {
  id: number
  files: ManifestSource[]
  previousAnalysis: AnalysisResult | undefined
  includeSchemas: boolean
  onAnalysis: (analysis: AnalysisResult) => void
  resolve: (diagnostics: Diagnostic[]) => void
  reject: (error: unknown) => void
  started: boolean
  busyTimer: ReturnType<typeof setTimeout> | null
  /** Posted with a busy limit to a worker that was not ready; the limit starts with its first message. */
  awaitingReady: boolean
}

function supersededError(): DOMException {
  return new DOMException('Analysis superseded', 'AbortError')
}

export class AnalysisWorkerClient {
  private worker: Worker | null = null
  private pending: PendingJob | null = null
  private sequence = 0
  /** True once the current worker has sent its first message, so it is loaded. */
  private workerReady = false

  /** Stops the current job. A worker that has started it is kept for the next job. */
  cancel(): void {
    const job = this.pending
    if (!job) return
    this.settle(job)
    job.reject(supersededError())
    if (!this.workerReady) this.terminateWorker()
  }

  dispose(): void {
    this.cancel()
    this.terminateWorker()
  }

  /** Hands over the analysis as soon as it is ready. The promise resolves with the schema results, which can take longer. */
  analyze(
    files: ManifestSource[],
    previousAnalysis: AnalysisResult | undefined,
    includeSchemas: boolean,
    onAnalysis: (analysis: AnalysisResult) => void,
  ): Promise<Diagnostic[]> {
    const previous = this.pending
    if (previous) {
      this.settle(previous)
      previous.reject(supersededError())
    }
    const id = ++this.sequence
    return new Promise<Diagnostic[]>((resolve, reject) => {
      const job: PendingJob = {
        id, files, previousAnalysis, includeSchemas, onAnalysis, resolve, reject,
        started: false, busyTimer: null, awaitingReady: false,
      }
      this.pending = job
      this.post(job, true)
    })
  }

  private post(job: PendingJob, withBusyLimit: boolean): void {
    const worker = this.worker ?? this.createWorker()
    if (withBusyLimit && this.workerReady) this.startBusyTimer(job)
    else if (withBusyLimit) job.awaitingReady = true
    worker.postMessage({
      id: job.id,
      files: job.files,
      previousAnalysis: job.previousAnalysis,
      includeSchemas: job.includeSchemas,
    })
  }

  private createWorker(): Worker {
    const worker = new Worker(new URL('./analysis.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (event: MessageEvent) => {
      if (this.worker === worker && !this.workerReady) this.markReady()
      this.handleMessage(event.data)
    }
    worker.onerror = (event) => {
      event.preventDefault()
      const job = this.pending
      if (job) {
        this.settle(job)
        job.reject(new Error('Analysis worker failed.'))
      }
      if (this.worker === worker) this.worker = null
      worker.terminate()
    }
    this.worker = worker
    this.workerReady = false
    return worker
  }

  private handleMessage(data: { id: number; started?: boolean; analysis?: AnalysisResult; error?: string; schemaDiagnostics?: Diagnostic[] }): void {
    const job = this.pending
    if (!job || data.id !== job.id) return
    if (data.started) {
      job.started = true
      this.clearBusyTimer(job)
      return
    }
    if (data.analysis) {
      job.onAnalysis(data.analysis)
      return
    }
    this.settle(job)
    if (data.error) job.reject(new Error(data.error))
    else job.resolve(data.schemaDiagnostics ?? [])
  }

  /** The first message of the current worker proves it is loaded, so a waiting job's limit starts now. */
  private markReady(): void {
    this.workerReady = true
    const job = this.pending
    if (job && job.awaitingReady && !job.started) this.startBusyTimer(job)
  }

  private startBusyTimer(job: PendingJob): void {
    job.awaitingReady = false
    job.busyTimer = setTimeout(() => this.replaceBusyWorker(job), BUSY_LIMIT_MS)
  }

  /** The worker has not started the job in time. Replace it once; the new worker has no limit. */
  private replaceBusyWorker(job: PendingJob): void {
    job.busyTimer = null
    if (this.pending !== job || job.started) return
    this.terminateWorker()
    this.post(job, false)
  }

  private clearBusyTimer(job: PendingJob): void {
    if (job.busyTimer === null) return
    clearTimeout(job.busyTimer)
    job.busyTimer = null
  }

  /** Ends the job's hold on the client: no timer survives and no late message is taken. */
  private settle(job: PendingJob): void {
    this.clearBusyTimer(job)
    if (this.pending === job) this.pending = null
  }

  private terminateWorker(): void {
    this.worker?.terminate()
    this.worker = null
  }
}
