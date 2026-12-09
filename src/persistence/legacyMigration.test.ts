import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { migrateLegacyStorage } from './legacyMigration'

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

  it('does nothing when no legacy data exists', async () => {
    await migrateLegacyStorage()

    expect(localStorage.length).toBe(0)
    expect(fake.has(LEGACY_DB)).toBe(false)
    expect(fake.has(NEW_DB)).toBe(false)
  })
})
