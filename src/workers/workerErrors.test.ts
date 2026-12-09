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
    const pending = client.analyze([], undefined, false)
    const expectation = expect(pending).rejects.toThrow('Analysis worker failed.')

    const event = FailingWorker.instances[0]!.fail()

    await expectation
    expect(event.defaultPrevented).toBe(true)
    expect(FailingWorker.instances[0]!.terminated).toBe(true)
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
