// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Diagnostic } from '../core'
import { AnalysisWorkerClient, BUSY_LIMIT_MS } from './analysisClient'

interface PostedJob {
  id: number
}

class FakeWorker {
  static instances: FakeWorker[] = []
  onmessage: ((event: MessageEvent) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  terminated = false
  posted: PostedJob[] = []

  constructor() {
    FakeWorker.instances.push(this)
  }

  postMessage(data: PostedJob): void {
    this.posted.push(data)
  }

  terminate(): void {
    this.terminated = true
  }

  answer(data: unknown): void {
    this.onmessage?.({ data } as MessageEvent)
  }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  FakeWorker.instances = []
})

describe('analysis worker client', () => {
  it('replaces a busy worker after the busy limit, and posts the job once more to the new worker', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('Worker', FakeWorker)
    const client = new AnalysisWorkerClient()
    const pending = client.analyze([], undefined, false, vi.fn())
    FakeWorker.instances[0]!.answer({ id: 0 })

    vi.advanceTimersByTime(BUSY_LIMIT_MS - 1)
    expect(FakeWorker.instances).toHaveLength(1)
    vi.advanceTimersByTime(1)

    expect(FakeWorker.instances).toHaveLength(2)
    expect(FakeWorker.instances[0]!.terminated).toBe(true)
    expect(FakeWorker.instances[1]!.posted.map((job) => job.id)).toEqual([1])

    // The new worker gets no busy limit of its own.
    vi.advanceTimersByTime(BUSY_LIMIT_MS * 10)
    expect(FakeWorker.instances).toHaveLength(2)

    const worker = FakeWorker.instances[1]!
    worker.answer({ id: 1, started: true })
    worker.answer({ id: 1, schemaDiagnostics: [] })
    await expect(pending).resolves.toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('reuses a worker that reports each job started in time, so five quick edits create one worker', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('Worker', FakeWorker)
    const client = new AnalysisWorkerClient()
    const outcomes: Promise<unknown>[] = []

    for (let edit = 1; edit <= 5; edit += 1) {
      outcomes.push(client.analyze([], undefined, false, vi.fn()))
      FakeWorker.instances[0]!.answer({ id: edit, started: true })
    }
    const settled = outcomes.map((outcome) => outcome.then(() => 'resolved', () => 'rejected'))
    FakeWorker.instances[0]!.answer({ id: 5, schemaDiagnostics: [] as Diagnostic[] })

    expect(FakeWorker.instances).toHaveLength(1)
    expect(FakeWorker.instances[0]!.terminated).toBe(false)
    expect(await Promise.all(settled)).toEqual(['rejected', 'rejected', 'rejected', 'rejected', 'resolved'])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('leaves no timer behind when a job is cancelled or the client is disposed', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('Worker', FakeWorker)
    const client = new AnalysisWorkerClient()

    const cancelled = expect(client.analyze([], undefined, false, vi.fn())).rejects.toThrow('superseded')
    client.cancel()
    await cancelled
    expect(vi.getTimerCount()).toBe(0)

    const disposed = expect(client.analyze([], undefined, false, vi.fn())).rejects.toThrow('superseded')
    client.dispose()
    await disposed
    expect(vi.getTimerCount()).toBe(0)
    expect(FakeWorker.instances.every((worker) => worker.terminated)).toBe(true)
  })

  it('does not replace a worker that has sent nothing yet, however long it takes to load', () => {
    vi.useFakeTimers()
    vi.stubGlobal('Worker', FakeWorker)
    const client = new AnalysisWorkerClient()
    void client.analyze([], undefined, false, vi.fn()).catch(() => undefined)

    vi.advanceTimersByTime(BUSY_LIMIT_MS * 2)

    expect(FakeWorker.instances).toHaveLength(1)
    expect(FakeWorker.instances[0]!.terminated).toBe(false)
  })

  it('replaces a ready worker 5 s after its first message when the job has not started', () => {
    vi.useFakeTimers()
    vi.stubGlobal('Worker', FakeWorker)
    const client = new AnalysisWorkerClient()
    void client.analyze([], undefined, false, vi.fn()).catch(() => undefined)
    FakeWorker.instances[0]!.answer({ id: 0 })

    vi.advanceTimersByTime(BUSY_LIMIT_MS - 1)
    expect(FakeWorker.instances).toHaveLength(1)
    vi.advanceTimersByTime(1)

    expect(BUSY_LIMIT_MS).toBe(5000)
    expect(FakeWorker.instances).toHaveLength(2)
    expect(FakeWorker.instances[0]!.terminated).toBe(true)
  })

  it('does not replace a worker that starts the job within the busy limit', () => {
    vi.useFakeTimers()
    vi.stubGlobal('Worker', FakeWorker)
    const client = new AnalysisWorkerClient()
    void client.analyze([], undefined, false, vi.fn()).catch(() => undefined)
    FakeWorker.instances[0]!.answer({ id: 0 })
    vi.advanceTimersByTime(BUSY_LIMIT_MS - 1)
    FakeWorker.instances[0]!.answer({ id: 1, started: true })

    vi.advanceTimersByTime(BUSY_LIMIT_MS * 2)

    expect(FakeWorker.instances).toHaveLength(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps a worker that has started the job when the job is cancelled', async () => {
    vi.stubGlobal('Worker', FakeWorker)
    const client = new AnalysisWorkerClient()
    const cancelled = expect(client.analyze([], undefined, false, vi.fn())).rejects.toThrow('superseded')
    FakeWorker.instances[0]!.answer({ id: 1, started: true })

    client.cancel()
    await cancelled

    expect(FakeWorker.instances[0]!.terminated).toBe(false)
  })
})

describe('analysis worker job order', () => {
  it('stops an older job between two files, and only the newest job posts an analysis', async () => {
    const posted: { id: number; analysis?: unknown; started?: boolean }[] = []
    vi.stubGlobal('postMessage', (value: { id: number; analysis?: unknown; started?: boolean }) => posted.push(value))
    await import('./analysis.worker')
    const worker = globalThis as unknown as { onmessage: (event: MessageEvent) => Promise<void> }
    const jobFiles = (tag: string) => [
      { fileName: `a-${tag}.yaml`, source: `apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: a-${tag}\n` },
      { fileName: `b-${tag}.yaml`, source: `apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: b-${tag}\n` },
    ]

    const older = worker.onmessage({ data: { id: 101, files: jobFiles('older'), includeSchemas: false } } as MessageEvent)
    const newer = worker.onmessage({ data: { id: 102, files: jobFiles('newer'), includeSchemas: false } } as MessageEvent)
    await Promise.all([older, newer])

    expect(posted.filter((message) => message.analysis !== undefined).map((message) => message.id)).toEqual([102])
    expect(posted.filter((message) => message.id === 101 && message.started !== true)).toEqual([])
    expect(posted.filter((message) => message.started === true).map((message) => message.id)).toEqual([101, 102])
    vi.unstubAllGlobals()
  })
})
