// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { analyzeManifestSet } from '../core'
import type { AnalysisResult } from '../core'
import { DEFAULT_VIEW_MODE } from '../core/viewModes'
import type { StoredProject } from '../persistence/projectRepository'
import { createWorkspaceStore, DEFAULT_FILE_NAME, DEFAULT_SOURCE } from './workspace'

const storage = vi.hoisted(() => ({ project: null as StoredProject | null }))

vi.mock('../persistence/projectRepository', () => {
  class ProjectRepository {
    async getProject(): Promise<StoredProject | null> {
      return storage.project
    }
    async touchProject(): Promise<void> {}
    async saveProject(project: StoredProject): Promise<StoredProject> {
      return { ...project, revision: project.revision + 1 }
    }
  }
  class ProjectPersistenceError extends Error {}
  return { ProjectRepository, ProjectPersistenceError }
})

/** Answers each job after a macrotask, as a real worker does. */
class AnswerLaterWorker {
  static created = 0
  onmessage: ((event: MessageEvent) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null

  constructor() {
    AnswerLaterWorker.created += 1
  }

  postMessage(job: { id: number; files: { fileName: string; source: string }[]; previousAnalysis: undefined }): void {
    setTimeout(() => {
      this.onmessage?.({ data: { id: job.id, started: true } } as MessageEvent)
      const analysis = analyzeManifestSet(job.files, job.previousAnalysis)
      this.onmessage?.({ data: { id: job.id, analysis } } as MessageEvent)
      this.onmessage?.({ data: { id: job.id, schemaDiagnostics: [] } } as MessageEvent)
    }, 0)
  }

  terminate(): void {}
}

const LARGE_SOURCE = `${DEFAULT_SOURCE}\n${'# filler line that makes the project large\n'.repeat(12_000)}`

function savedProject(source: string): StoredProject {
  return {
    schemaVersion: 2,
    id: 'saved',
    name: 'Saved project',
    revision: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    lastOpenedAt: '2026-01-01T00:00:00.000Z',
    secretPersistenceOptIn: false,
    activeVariantId: 'base',
    viewMode: DEFAULT_VIEW_MODE,
    variants: [{
      id: 'base',
      name: 'Base',
      activeFileId: 'file-1',
      layout: {},
      files: [{ id: 'file-1', name: DEFAULT_FILE_NAME, source, revision: 0, containsSecret: false }],
    }],
  }
}

beforeEach(() => {
  AnswerLaterWorker.created = 0
  vi.stubGlobal('Worker', AnswerLaterWorker)
})

afterEach(() => {
  storage.project = null
  vi.unstubAllGlobals()
})

describe('opening saved projects', () => {
  it('opens a large saved project without analysing it on the page, then receives its analysis', async () => {
    storage.project = savedProject(LARGE_SOURCE)
    const store = createWorkspaceStore(DEFAULT_SOURCE, DEFAULT_FILE_NAME, { persistence: true, workers: true })

    await store.getState().openProject('saved')

    expect(store.getState().currentAnalysis).toBeNull()
    expect(store.getState().lastValidAnalysis).toBeNull()
    await vi.waitFor(() => expect(store.getState().currentAnalysis).not.toBeNull())
    expect(store.getState().currentAnalysis!.resources.length).toBeGreaterThan(0)
    expect(AnswerLaterWorker.created).toBe(1)
  })

  it('opens a small saved project synchronously on the page, without a worker', async () => {
    storage.project = savedProject(DEFAULT_SOURCE)
    const store = createWorkspaceStore(DEFAULT_SOURCE, DEFAULT_FILE_NAME, { persistence: true, workers: true })

    await store.getState().openProject('saved')

    expect(store.getState().currentAnalysis?.resources.length).toBeGreaterThan(0)
    expect(AnswerLaterWorker.created).toBe(0)
  })
})

interface HeldJob {
  worker: HeldWorker
  id: number
  files: { fileName: string; source: string }[]
  previousAnalysis: AnalysisResult | undefined
}

/** Keeps each posted job until the test answers it, so an answer can arrive after the user moved on. */
class HeldWorker {
  static jobs: HeldJob[] = []
  onmessage: ((event: MessageEvent) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null

  postMessage(job: Omit<HeldJob, 'worker'>): void {
    HeldWorker.jobs.push({ ...job, worker: this })
  }

  terminate(): void {}
}

function answerHeldJob(job: HeldJob): void {
  const send = job.worker.onmessage
  send?.({ data: { id: job.id, started: true } } as MessageEvent)
  send?.({ data: { id: job.id, analysis: analyzeManifestSet(job.files, job.previousAnalysis) } } as MessageEvent)
  send?.({ data: { id: job.id, schemaDiagnostics: [] } } as MessageEvent)
}

describe('stale worker answers', () => {
  beforeEach(() => {
    HeldWorker.jobs = []
    vi.stubGlobal('Worker', HeldWorker)
  })

  it('drops a large variant answer that arrives after switching to a small variant', () => {
    const store = createWorkspaceStore(DEFAULT_SOURCE, DEFAULT_FILE_NAME, { persistence: false, workers: true })
    store.getState().createVariant('Large')
    store.getState().importFiles([{ fileName: DEFAULT_FILE_NAME, source: LARGE_SOURCE }])
    store.getState().analyzeNow()
    const largeJob = HeldWorker.jobs.at(-1)!

    store.getState().activateVariant('base')
    const smallAnalysis = store.getState().currentAnalysis
    answerHeldJob(largeJob)

    expect(smallAnalysis).not.toBeNull()
    expect(store.getState().currentAnalysis).toBe(smallAnalysis)
  })

  it('drops a large project answer that arrives after opening a small project', async () => {
    storage.project = savedProject(LARGE_SOURCE)
    const store = createWorkspaceStore(DEFAULT_SOURCE, DEFAULT_FILE_NAME, { persistence: true, workers: true })
    await store.getState().openProject('saved')
    const largeJob = HeldWorker.jobs.at(-1)!

    storage.project = savedProject(DEFAULT_SOURCE)
    await store.getState().openProject('saved')
    const smallAnalysis = store.getState().currentAnalysis
    answerHeldJob(largeJob)

    expect(smallAnalysis).not.toBeNull()
    expect(store.getState().currentAnalysis).toBe(smallAnalysis)
  })

  it('drops a large project answer that arrives after creating a new project', async () => {
    storage.project = savedProject(LARGE_SOURCE)
    const store = createWorkspaceStore(DEFAULT_SOURCE, DEFAULT_FILE_NAME, { persistence: true, workers: true })
    await store.getState().openProject('saved')
    const largeJob = HeldWorker.jobs.at(-1)!

    await store.getState().createProject('Fresh')
    const freshAnalysis = store.getState().currentAnalysis
    answerHeldJob(largeJob)

    expect(freshAnalysis).not.toBeNull()
    expect(store.getState().currentAnalysis).toBe(freshAnalysis)
  })

  it('posts one worker job for repeated analyses of unchanged files, and a new job after an edit', () => {
    const store = createWorkspaceStore(DEFAULT_SOURCE, DEFAULT_FILE_NAME, { persistence: false, workers: true })

    store.getState().analyzeNow()
    store.getState().analyzeNow()
    expect(HeldWorker.jobs).toHaveLength(1)

    store.getState().setSource(`${DEFAULT_SOURCE}\n# edited\n`)
    store.getState().analyzeNow()
    expect(HeldWorker.jobs).toHaveLength(2)
  })
})
