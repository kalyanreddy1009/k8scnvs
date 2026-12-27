// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AnalysisWorkerClient } from './analysisClient'
import { runLayout } from './layoutClient'

vi.mock('./layoutEngine', () => ({
  calculateElkLayout: vi.fn().mockResolvedValue({}),
}))

class FailingWorker {
  static instances: FailingWorker[] = []
  onmessage: ((event: MessageEvent) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  terminated = false

  constructor() {
    FailingWorker.instances.push(this)
  }

  postMessage(): void {}
  terminate(): void {
    this.terminated = true
  }

  answer(data: unknown): void {
    this.onmessage?.({ data } as MessageEvent)
  }

  fail(): ErrorEvent {
    const event = new ErrorEvent('error', { cancelable: true })
    this.onerror?.(event)
    return event
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  FailingWorker.instances = []
})

describe('worker error reporting', () => {
  it('handles analysis worker errors without leaking an unhandled ErrorEvent', async () => {
    vi.stubGlobal('Worker', FailingWorker)
    const client = new AnalysisWorkerClient()
    const pending = client.analyze([], undefined, false, vi.fn())
    const expectation = expect(pending).rejects.toThrow('Analysis worker failed.')

    const event = FailingWorker.instances[0]!.fail()

    await expectation
    expect(event.defaultPrevented).toBe(true)
    expect(FailingWorker.instances[0]!.terminated).toBe(true)
  })

  it('hands over the analysis before the schema results', async () => {
    vi.stubGlobal('Worker', FailingWorker)
    const onAnalysis = vi.fn()
    const pending = new AnalysisWorkerClient().analyze([], undefined, true, onAnalysis)
    const worker = FailingWorker.instances[0]!

    worker.answer({ id: 1, analysis: { valid: true } })
    expect(onAnalysis).toHaveBeenCalledWith({ valid: true })

    worker.answer({ id: 1, schemaDiagnostics: [] })
    await expect(pending).resolves.toEqual([])
  })

  it('keeps a busy worker for the next job, and answers only the newest job', async () => {
    vi.stubGlobal('Worker', FailingWorker)
    const client = new AnalysisWorkerClient()
    const first = expect(client.analyze([], undefined, true, vi.fn())).rejects.toThrow('superseded')
    const onAnalysis = vi.fn()
    const second = client.analyze([], undefined, true, onAnalysis)
    expect(FailingWorker.instances).toHaveLength(1)
    expect(FailingWorker.instances[0]!.terminated).toBe(false)

    // The superseded job's late answers must not reach the newest job.
    const worker = FailingWorker.instances[0]!
    worker.answer({ id: 1, analysis: { valid: false } })
    worker.answer({ id: 2, started: true })
    worker.answer({ id: 2, analysis: { valid: true } })
    expect(onAnalysis).toHaveBeenCalledTimes(1)
    expect(onAnalysis).toHaveBeenCalledWith({ valid: true })
    worker.answer({ id: 2, schemaDiagnostics: [] })
    await expect(second).resolves.toEqual([])
    await first
  })

  it('falls back from layout worker errors without leaking an unhandled ErrorEvent', async () => {
    vi.stubGlobal('Worker', FailingWorker)
    const job = runLayout({ nodes: [], edges: [] })

    const event = FailingWorker.instances[0]!.fail()

    expect(event.defaultPrevented).toBe(true)
    await expect(job.promise).resolves.toEqual({})
    expect(FailingWorker.instances[0]!.terminated).toBe(true)
  })
})
