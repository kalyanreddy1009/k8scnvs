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

  it('stops a worker that is still analysing, but reuses one that only waits for schemas', async () => {
    vi.stubGlobal('Worker', FailingWorker)
    const client = new AnalysisWorkerClient()
    const first = expect(client.analyze([], undefined, true, vi.fn())).rejects.toThrow('superseded')
    const second = expect(client.analyze([], undefined, true, vi.fn())).rejects.toThrow('superseded')
    expect(FailingWorker.instances.map((worker) => worker.terminated)).toEqual([true, false])

    const worker = FailingWorker.instances[1]!
    worker.answer({ id: 2, analysis: { valid: true } })
    const onAnalysis = vi.fn()
    const third = client.analyze([], undefined, true, onAnalysis)
    expect(FailingWorker.instances).toHaveLength(2)

    // The late schema results of the second job must not settle the third.
    worker.answer({ id: 2, schemaDiagnostics: ['late'] })
    worker.answer({ id: 3, analysis: { valid: true } })
    worker.answer({ id: 3, schemaDiagnostics: [] })
    await expect(third).resolves.toEqual([])
    expect(onAnalysis).toHaveBeenCalledTimes(1)
    await Promise.all([first, second])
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
