// SPDX-License-Identifier: AGPL-3.0-only
import { openDatabase, sanitizeProject, type StoredProject } from './projectRepository'

// One-time migration from the pre-rename product name (kubecanvas) to k8scnvs.
// The legacy names are intentionally kept here and only here.
const LEGACY_THEME_KEY = 'kubecanvas-theme'
const LEGACY_LEARNING_PREFIX = 'kubecanvas-learning-v1:'
const LEGACY_DATABASE_NAME = 'kubecanvas-projects'
const LEGACY_SESSION_KEY = 'kubecanvas-helper-session-v1'
const THEME_KEY = 'k8scnvs-theme'
const LEARNING_PREFIX = 'k8scnvs-learning-v1:'
const PROJECTS_STORE = 'projects'
const BACKUPS_STORE = 'migrationBackups'
// The migration runs before the first render; a blocked open or delete must never stall the app.
export const MIGRATION_TIMEOUT_MS = 3000

function legacyStorageKeys(storage: Storage): string[] {
  const keys: string[] = []
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index)
    if (key !== null) keys.push(key)
  }
  return keys.filter((key) => key === LEGACY_THEME_KEY || key.startsWith(LEGACY_LEARNING_PREFIX))
}

function newKeyFor(legacyKey: string): string {
  if (legacyKey === LEGACY_THEME_KEY) return THEME_KEY
  return `${LEARNING_PREFIX}${legacyKey.slice(LEGACY_LEARNING_PREFIX.length)}`
}

function migrateLocalStorage(storage: Storage): void {
  for (const legacyKey of legacyStorageKeys(storage)) {
    try {
      const value = storage.getItem(legacyKey)
      const newKey = newKeyFor(legacyKey)
      if (value !== null && storage.getItem(newKey) === null) {
        storage.setItem(newKey, value)
      }
      storage.removeItem(legacyKey)
    } catch (error) {
      console.warn(`k8scnvs: could not migrate the saved setting "${legacyKey}"; it was kept as is.`, error)
    }
  }
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error ?? new Error('Legacy project copy was aborted.'))
    transaction.onerror = () => reject(transaction.error)
  })
}

async function legacyDatabaseExists(): Promise<boolean> {
  if (typeof indexedDB === 'undefined' || typeof indexedDB.databases !== 'function') return false
  const databases = await indexedDB.databases()
  return databases.some((database) => database.name === LEGACY_DATABASE_NAME)
}

async function openLegacyDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(LEGACY_DATABASE_NAME)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function readLegacyRecords(source: IDBDatabase): Promise<Map<string, unknown[]>> {
  const storeNames = Array.from(source.objectStoreNames)
  const transaction = source.transaction(storeNames, 'readonly')
  const pending = storeNames.map((name) => [name, requestResult(transaction.objectStore(name).getAll())] as const)
  const records = new Map<string, unknown[]>()
  for (const [name, request] of pending) {
    records.set(name, await request)
  }
  return records
}

function isProjectRecord(value: unknown): value is StoredProject {
  return typeof value === 'object' && value !== null && Array.isArray((value as { variants?: unknown }).variants)
}

// Legacy records go through the same scrubbing as a normal save, so a Secret that was
// persisted by an older build is not copied into the new database.
function sanitizeRecord(storeName: string, record: unknown): unknown {
  if (storeName === PROJECTS_STORE) {
    return isProjectRecord(record) ? sanitizeProject(record) : record
  }
  if (storeName !== BACKUPS_STORE || typeof record !== 'object' || record === null) return record
  const backup = record as { json?: unknown }
  if (typeof backup.json !== 'string') return record
  try {
    const project: unknown = JSON.parse(backup.json)
    if (!isProjectRecord(project)) return record
    return { ...record, json: JSON.stringify({ ...sanitizeProject(project), schemaVersion: project.schemaVersion }) }
  } catch {
    // An unreadable backup cannot be verified Secret-free, so it is not copied.
    console.warn('k8scnvs: skipped a legacy backup that could not be checked for Secrets.')
    return undefined
  }
}

async function writeRecords(target: IDBDatabase, records: Map<string, unknown[]>): Promise<void> {
  const storeNames = [...records.keys()]
  const transaction = target.transaction(storeNames, 'readwrite')
  let skipped = 0
  for (const name of storeNames) {
    const store = transaction.objectStore(name)
    for (const record of records.get(name) ?? []) {
      let sanitized: unknown
      try {
        sanitized = sanitizeRecord(name, record)
      } catch {
        // One malformed record must not abort the copy; it cannot be verified, so it is left behind.
        skipped += 1
        continue
      }
      if (sanitized !== undefined) store.put(sanitized)
    }
  }
  if (skipped > 0) console.warn(`k8scnvs: skipped ${skipped} saved legacy record(s) that could not be checked for Secrets.`)
  await transactionDone(transaction)
}

async function newDatabaseHasProjects(target: IDBDatabase): Promise<boolean> {
  const count = await requestResult(target.transaction(PROJECTS_STORE, 'readonly').objectStore(PROJECTS_STORE).count())
  return count > 0
}

function deleteLegacyDatabase(): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(LEGACY_DATABASE_NAME)
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('The legacy project database is still open in another tab.'))
  })
}

async function copyLegacyProjects(): Promise<void> {
  const target = await openDatabase()
  try {
    // When the new database already has projects, nothing is copied, but the legacy database is
    // still deleted because old builds may have stored Secrets in it.
    if (!(await newDatabaseHasProjects(target))) {
      const source = await openLegacyDatabase()
      let records: Map<string, unknown[]>
      try {
        records = await readLegacyRecords(source)
      } finally {
        source.close()
      }
      await writeRecords(target, records)
    }
  } finally {
    target.close()
  }
  await deleteLegacyDatabase()
}

async function migrateProjectDatabase(): Promise<void> {
  if (!(await legacyDatabaseExists())) return
  try {
    await copyLegacyProjects()
  } catch (error) {
    console.warn('k8scnvs: could not move the saved projects to the new database; the old database was kept.', error)
  }
}

function withTimeout(work: Promise<void>): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      console.warn('k8scnvs: the saved-project migration timed out; continuing without it.')
      resolve()
    }, MIGRATION_TIMEOUT_MS)
    work.then(() => {
      clearTimeout(timer)
      resolve()
    }, (error: unknown) => {
      clearTimeout(timer)
      console.warn('k8scnvs: could not check for saved projects from the previous name.', error)
      resolve()
    })
  })
}

function clearLegacySessionKey(): void {
  if (typeof globalThis.sessionStorage === 'undefined') return
  try {
    globalThis.sessionStorage.removeItem(LEGACY_SESSION_KEY)
  } catch (error) {
    console.warn('k8scnvs: could not remove the saved session from the previous name.', error)
  }
}

export async function migrateLegacyStorage(): Promise<void> {
  try {
    migrateLocalStorage(globalThis.localStorage)
  } catch (error) {
    console.warn('k8scnvs: could not read saved settings for migration.', error)
  }
  clearLegacySessionKey()
  await withTimeout(migrateProjectDatabase())
}
