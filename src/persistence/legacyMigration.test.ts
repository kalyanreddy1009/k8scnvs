// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MIGRATION_TIMEOUT_MS, migrateLegacyStorage } from './legacyMigration'

// Minimal in-memory IndexedDB stand-in. fake-indexeddb is not installed, so only the
// calls used by the migration and the project repository are implemented.
interface FakeStore {
  keyPath: string
  records: Map<unknown, unknown>
}

interface FakeDatabase {
  version: number
  stores: Map<string, FakeStore>
}

function later(callback: () => void): void {
  setTimeout(callback, 0)
}

function createFakeIndexedDB() {
  const databases = new Map<string, FakeDatabase>()

  function makeStoreApi(store: FakeStore) {
    const keyOf = (value: unknown): unknown => (value as Record<string, unknown>)[store.keyPath]
    const request = <T>(run: () => T) => {
      const target: { result?: T; onsuccess?: ((event: { target: unknown }) => void) | null; onerror?: (() => void) | null; error?: unknown } = {}
      later(() => {
        try {
          target.result = run()
          target.onsuccess?.({ target })
        } catch (error) {
          target.error = error
          target.onerror?.()
        }
      })
      return target
    }
    return {
      get: (key: unknown) => request(() => store.records.get(key) ?? undefined),
      getAll: () => request(() => [...store.records.values()]),
      count: () => request(() => store.records.size),
      put: (value: unknown) => request(() => {
        store.records.set(keyOf(value), value)
        return keyOf(value)
      }),
      delete: (key: unknown) => request(() => {
        store.records.delete(key)
        return undefined
      }),
      openCursor: () => request(() => null),
    }
  }

  function makeDatabase(name: string, record: FakeDatabase) {
    const objectStoreNames = [...record.stores.keys()] as string[] & { contains: (name: string) => boolean }
    objectStoreNames.contains = (storeName: string) => record.stores.has(storeName)
    const transaction = (names: string | string[]) => {
      const list = Array.isArray(names) ? names : [names]
      const missing = list.find((storeName) => !record.stores.has(storeName))
      if (missing) throw new Error(`No object store named ${missing} in ${name}`)
      const listeners: { complete?: () => void } = {}
      const tx = {
        error: null,
        oncomplete: null as (() => void) | null,
        onabort: null as (() => void) | null,
        onerror: null as (() => void) | null,
        objectStore: (storeName: string) => makeStoreApi(record.stores.get(storeName)!),
        abort: () => undefined,
      }
      later(() => {
        if (listeners.complete) listeners.complete()
        tx.oncomplete?.()
      })
      return tx
    }
    return {
      name,
      version: record.version,
      objectStoreNames,
      transaction,
      close: () => undefined,
      createObjectStore: (storeName: string, options?: { keyPath?: string }) => {
        record.stores.set(storeName, { keyPath: options?.keyPath ?? 'id', records: new Map() })
        return makeStoreApi(record.stores.get(storeName)!)
      },
    }
  }

  return {
    databases: async () => [...databases.entries()].map(([name, record]) => ({ name, version: record.version })),
    open: (name: string, version?: number) => {
      const request: { result?: unknown; onsuccess?: (() => void) | null; onerror?: (() => void) | null; onupgradeneeded?: ((event: unknown) => void) | null; transaction?: unknown } = {}
      later(() => {
        const existing = databases.get(name)
        const record = existing ?? { version: 0, stores: new Map<string, FakeStore>() }
        databases.set(name, record)
        const target = version ?? record.version
        if (target > record.version) {
          const oldVersion = record.version
          record.version = target
          const database = makeDatabase(name, record)
          request.result = database
          request.transaction = {
            objectStore: (storeName: string) => makeStoreApi(record.stores.get(storeName)!),
          }
          request.onupgradeneeded?.({ oldVersion, newVersion: target })
        }
        request.result = makeDatabase(name, record)
        request.onsuccess?.()
      })
      return request
    },
    deleteDatabase: (name: string) => {
      const request: { onsuccess?: (() => void) | null; onerror?: (() => void) | null; onblocked?: (() => void) | null } = {}
      later(() => {
        databases.delete(name)
        request.onsuccess?.()
      })
      return request
    },
    seed: (name: string, stores: Record<string, { keyPath: string; rows: unknown[] }>) => {
      const record: FakeDatabase = { version: 2, stores: new Map() }
      for (const [storeName, definition] of Object.entries(stores)) {
        const records = new Map<unknown, unknown>()
        for (const row of definition.rows) {
          records.set((row as Record<string, unknown>)[definition.keyPath], row)
        }
        record.stores.set(storeName, { keyPath: definition.keyPath, records })
      }
      databases.set(name, record)
    },
    has: (name: string) => databases.has(name),
    rows: (name: string, storeName: string) => [...(databases.get(name)?.stores.get(storeName)?.records.values() ?? [])],
  }
}

const LF = String.fromCharCode(10)
const LEGACY_DB = 'kubecanvas-projects'
const NEW_DB = 'k8scnvs-projects'

describe('migrateLegacyStorage', () => {
  let fake: ReturnType<typeof createFakeIndexedDB>

  beforeEach(() => {
    localStorage.clear()
    fake = createFakeIndexedDB()
    vi.stubGlobal('indexedDB', fake)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  it('moves the theme value to the new key and removes the old key', async () => {
    localStorage.setItem('kubecanvas-theme', 'light')

    await migrateLegacyStorage()

    expect(localStorage.getItem('k8scnvs-theme')).toBe('light')
    expect(localStorage.getItem('kubecanvas-theme')).toBeNull()
  })

  it('moves every learning progress key to the new prefix', async () => {
    localStorage.setItem('kubecanvas-learning-v1:project-a', '{"a":1}')
    localStorage.setItem('kubecanvas-learning-v1:project-b', '{"b":2}')

    await migrateLegacyStorage()

    expect(localStorage.getItem('k8scnvs-learning-v1:project-a')).toBe('{"a":1}')
    expect(localStorage.getItem('k8scnvs-learning-v1:project-b')).toBe('{"b":2}')
    expect(localStorage.getItem('kubecanvas-learning-v1:project-a')).toBeNull()
    expect(localStorage.getItem('kubecanvas-learning-v1:project-b')).toBeNull()
  })

  it('does not overwrite an existing new key and still removes the old key', async () => {
    localStorage.setItem('kubecanvas-theme', 'light')
    localStorage.setItem('k8scnvs-theme', 'dark')

    await migrateLegacyStorage()

    expect(localStorage.getItem('k8scnvs-theme')).toBe('dark')
    expect(localStorage.getItem('kubecanvas-theme')).toBeNull()
  })

  it('copies projects from the old database into the new one and deletes the old database', async () => {
    fake.seed(LEGACY_DB, {
      projects: { keyPath: 'id', rows: [{ id: 'p1', name: 'Shop' }] },
      migrationBackups: { keyPath: 'projectId', rows: [{ projectId: 'p1', json: '{}' }] },
    })

    await migrateLegacyStorage()

    expect(fake.rows(NEW_DB, 'projects')).toEqual([{ id: 'p1', name: 'Shop' }])
    expect(fake.rows(NEW_DB, 'migrationBackups')).toEqual([{ projectId: 'p1', json: '{}' }])
    expect(fake.has(LEGACY_DB)).toBe(false)
  })

  it('scrubs a Secret-bearing legacy project exactly as a normal save would', async () => {
    const secret = ['apiVersion: v1', 'kind: Secret', 'metadata:', '  name: s', 'data:', '  token: UFJJVkFURQ==', ''].join(LF)
    const pod = ['apiVersion: v1', 'kind: Pod', 'metadata:', '  name: p', ''].join(LF)
    const project = {
      id: 'p2',
      name: 'Leaky',
      secretPersistenceOptIn: false,
      variants: [{
        id: 'v1',
        name: 'main',
        layout: {},
        files: [
          { id: 'f1', name: 'secret.yaml', source: secret, savedSource: secret, revision: 1, containsSecret: false },
          { id: 'f2', name: 'pod.yaml', source: pod, savedSource: secret, revision: 1, containsSecret: false },
          { id: 'f3', name: 'ok.yaml', source: pod, savedSource: pod, revision: 1, containsSecret: false },
        ],
      }],
    }
    fake.seed(LEGACY_DB, {
      projects: { keyPath: 'id', rows: [project] },
      migrationBackups: { keyPath: 'projectId', rows: [
        { projectId: 'p2', json: JSON.stringify(project) },
        { projectId: 'p3', json: 'not json' },
      ] },
    })

    await migrateLegacyStorage()

    const [copied] = fake.rows(NEW_DB, 'projects') as typeof project[]
    const files = copied.variants[0].files as Array<Record<string, unknown>>
    expect(JSON.stringify(copied)).not.toContain('UFJJVkFURQ')
    expect(files[0]).toMatchObject({ containsSecret: true, secretSourceOmitted: true })
    expect(files[0]).not.toHaveProperty('source')
    expect(files[0]).not.toHaveProperty('savedSource')
    expect(files[1]).toMatchObject({ source: pod, containsSecret: true })
    expect(files[1]).not.toHaveProperty('savedSource')
    expect(files[2]).toMatchObject({ source: pod, savedSource: pod, containsSecret: false })
    const backups = fake.rows(NEW_DB, 'migrationBackups') as Array<{ projectId: string; json: string }>
    expect(backups.map((backup) => backup.projectId)).toEqual(['p2'])
    expect(backups[0].json).not.toContain('UFJJVkFURQ')
  })

  it('stops waiting after the timeout when the legacy database check never completes', async () => {
    vi.useFakeTimers()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.stubGlobal('indexedDB', { databases: () => new Promise(() => undefined) })
    try {
      let finished = false
      const pending = migrateLegacyStorage().then(() => { finished = true })
      await vi.advanceTimersByTimeAsync(MIGRATION_TIMEOUT_MS - 1)
      expect(finished).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      await pending
      expect(finished).toBe(true)
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('timed out'))
    } finally {
      vi.useRealTimers()
      warn.mockRestore()
    }
  })

  it('deletes the legacy database without copying when the new database already has projects', async () => {
    const legacySecret = { id: 'old', name: 'Old', variants: [{ id: 'v1', name: 'main', layout: {}, files: [] }] }
    fake.seed(NEW_DB, { projects: { keyPath: 'id', rows: [{ id: 'current', name: 'Current' }] } })
    fake.seed(LEGACY_DB, { projects: { keyPath: 'id', rows: [legacySecret] } })

    await migrateLegacyStorage()

    expect(fake.rows(NEW_DB, 'projects')).toEqual([{ id: 'current', name: 'Current' }])
    expect(fake.has(LEGACY_DB)).toBe(false)
  })

  it('skips a malformed legacy project, copies the rest and still deletes the legacy database', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      fake.seed(LEGACY_DB, {
        projects: { keyPath: 'id', rows: [
          { id: 'broken', name: 'Broken', variants: [{ id: 'v1', name: 'main', layout: {} }] },
          { id: 'good', name: 'Good', variants: [{ id: 'v2', name: 'main', layout: {}, files: [] }] },
        ] },
      })

      await migrateLegacyStorage()

      const copied = fake.rows(NEW_DB, 'projects') as Array<{ id: string }>
      expect(copied.map((project) => project.id)).toEqual(['good'])
      expect(fake.has(LEGACY_DB)).toBe(false)
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('skipped 1 saved legacy record'))
    } finally {
      warn.mockRestore()
    }
  })

  it('removes the legacy session key from sessionStorage', async () => {
    sessionStorage.setItem('kubecanvas-helper-session-v1', 'session-token')

    await migrateLegacyStorage()

    expect(sessionStorage.getItem('kubecanvas-helper-session-v1')).toBeNull()
  })

  it('keeps migrating when removing the legacy session key throws', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.stubGlobal('sessionStorage', {
      removeItem: () => {
        throw new Error('storage access denied')
      },
    })
    try {
      localStorage.setItem('kubecanvas-theme', 'dark')

      await migrateLegacyStorage()

      expect(localStorage.getItem('k8scnvs-theme')).toBe('dark')
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('session'), expect.any(Error))
    } finally {
      warn.mockRestore()
    }
  })

  it('does nothing when no legacy data exists', async () => {
    await migrateLegacyStorage()

    expect(localStorage.length).toBe(0)
    expect(fake.has(LEGACY_DB)).toBe(false)
    expect(fake.has(NEW_DB)).toBe(false)
  })
})
