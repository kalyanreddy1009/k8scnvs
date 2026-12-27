// SPDX-License-Identifier: AGPL-3.0-only
import { sourceMayContainSecret } from './secrets'
import type { GraphViewMode } from '../core/viewModes'

export const PERSISTENCE_DATABASE_NAME = 'k8scnvs-projects'
export const PROJECT_SCHEMA_VERSION = 2
const DATABASE_VERSION = 2

export interface StoredFile {
  id: string
  name: string
  source?: string
  savedSource?: string
  revision: number
  containsSecret: boolean
  secretSourceOmitted?: boolean
}

export interface StoredVariant {
  id: string
  name: string
  activeFileId: string
  layout: Record<string, { x: number; y: number }>
  layoutRevision?: number
  files: StoredFile[]
}

export interface StoredProject {
  schemaVersion: number
  id: string
  name: string
  revision: number
  createdAt: string
  updatedAt: string
  lastOpenedAt: string
  secretPersistenceOptIn: boolean
  activeVariantId: string
  viewMode: GraphViewMode
  variants: StoredVariant[]
}

export interface ProjectSummary {
  id: string
  name: string
  revision: number
  updatedAt: string
  lastOpenedAt: string
}

export type PersistenceErrorKind = 'unavailable' | 'quota' | 'blocked' | 'conflict' | 'unknown'

export class ProjectPersistenceError extends Error {
  constructor(
    public readonly kind: PersistenceErrorKind,
    message: string,
  ) {
    super(message)
    this.name = 'ProjectPersistenceError'
  }
}

function normalizeError(error: unknown): ProjectPersistenceError {
  if (error instanceof ProjectPersistenceError) return error
  const name = typeof error === 'object' && error !== null && 'name' in error
    ? String(error.name)
    : ''
  const message = error instanceof Error ? error.message : String(error)
  if (name === 'QuotaExceededError') {
    return new ProjectPersistenceError('quota', 'Browser storage is full. Your in-memory changes are not saved; free storage space and retry.')
  }
  return new ProjectPersistenceError('unknown', `Project storage failed: ${message}`)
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
    transaction.onabort = () => reject(transaction.error ?? new Error('Project storage transaction was aborted.'))
    transaction.onerror = () => reject(transaction.error)
  })
}

export async function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    throw new ProjectPersistenceError('unavailable', 'IndexedDB is unavailable. Projects remain in memory and are not saved.')
  }
  return new Promise((resolve, reject) => {
    let settled = false
    const request = indexedDB.open(PERSISTENCE_DATABASE_NAME, DATABASE_VERSION)
    const fail = (error: unknown) => {
      if (settled) return
      settled = true
      reject(normalizeError(error))
    }
    request.onupgradeneeded = (event: IDBVersionChangeEvent) => {
      const database = request.result
      const oldVersion = event.oldVersion
      if (oldVersion < 1) {
        database.createObjectStore('projects', { keyPath: 'id' })
      }
      if (oldVersion < 2) {
        if (!database.objectStoreNames.contains('migrationBackups')) {
          database.createObjectStore('migrationBackups', { keyPath: 'projectId' })
        }
        const projects = request.transaction!.objectStore('projects')
        const backups = request.transaction!.objectStore('migrationBackups')
        projects.openCursor().onsuccess = (event) => {
          const cursor = (event.target as IDBRequest<IDBCursorWithValue | null>).result
          if (!cursor) return
          const original = cursor.value as StoredProject
          const sanitized = sanitizeProject(original)
          backups.put({
            projectId: original.id,
            fromVersion: original.schemaVersion ?? oldVersion,
            migratedAt: new Date().toISOString(),
            json: JSON.stringify({ ...sanitized, schemaVersion: original.schemaVersion ?? oldVersion }),
          })
          cursor.update({
            ...sanitized,
            schemaVersion: PROJECT_SCHEMA_VERSION,
            viewMode: (original.viewMode as string) === 'design' ? 'application' : original.viewMode ?? 'application',
            variants: (sanitized.variants ?? []).map((variant) => ({
              ...variant,
              layout: variant.layout ?? {},
            })),
          })
          cursor.continue()
        }
      }
    }
    request.onblocked = () => fail(new ProjectPersistenceError(
      'blocked',
      'Project storage upgrade is blocked by another tab. Close older k8scnvs tabs and retry; no data was overwritten.',
    ))
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      if (settled) {
        request.result.close()
        return
      }
      settled = true
      request.result.onversionchange = () => request.result.close()
      resolve(request.result)
    }
  })
}

export function sanitizeProject(project: StoredProject): StoredProject {
  return {
    ...project,
    schemaVersion: PROJECT_SCHEMA_VERSION,
    variants: project.variants.map((variant) => ({
      ...variant,
      layout: { ...variant.layout },
      files: variant.files.map((file) => {
        const omittedSecret = file.secretSourceOmitted === true && (file.source === undefined || file.source === '')
        const sourceSecret = omittedSecret || (file.source !== undefined && sourceMayContainSecret(file.source))
        // The same text needs one check: `sourceSecret` already covers it.
        const savedSourceSecret = file.savedSource !== undefined && file.savedSource !== file.source
          && sourceMayContainSecret(file.savedSource)
        const containsSecret = sourceSecret || savedSourceSecret || (file.source === undefined && file.containsSecret)
        if (containsSecret && !project.secretPersistenceOptIn) {
          const omitted = {
            ...file,
            containsSecret: true,
            secretSourceOmitted: omittedSecret || sourceSecret,
          }
          if (sourceSecret) {
            delete omitted.source
            delete omitted.savedSource
          } else if (savedSourceSecret) {
            delete omitted.savedSource
          }
          return omitted
        }
        return {
          ...file,
          containsSecret,
          secretSourceOmitted: omittedSecret,
        }
      }),
    })),
  }
}

export class ProjectRepository {
  async listProjects(): Promise<ProjectSummary[]> {
    const database = await openDatabase()
    try {
      const projects = await requestResult(
        database.transaction('projects', 'readonly').objectStore('projects').getAll(),
      ) as StoredProject[]
      return projects.map(({ id, name, revision, updatedAt, lastOpenedAt }) => ({
        id, name, revision, updatedAt, lastOpenedAt,
      }))
    } catch (error) {
      throw normalizeError(error)
    } finally {
      database.close()
    }
  }

  async getProject(id: string): Promise<StoredProject | null> {
    const database = await openDatabase()
    try {
      return await requestResult(
        database.transaction('projects', 'readonly').objectStore('projects').get(id),
      ) as StoredProject | null ?? null
    } catch (error) {
      throw normalizeError(error)
    } finally {
      database.close()
    }
  }

  async saveProject(project: StoredProject, expectedRevision: number): Promise<StoredProject> {
    const database = await openDatabase()
    const transaction = database.transaction(['projects', 'migrationBackups'], 'readwrite')
    try {
      const store = transaction.objectStore('projects')
      const current = await requestResult(store.get(project.id)) as StoredProject | undefined
      const actualRevision = current?.revision ?? 0
      if (actualRevision !== expectedRevision || (!current && expectedRevision !== 0)) {
        throw new ProjectPersistenceError(
          'conflict',
          'This project changed in another tab. Your changes were not overwritten; reopen the newer saved revision or export your work.',
        )
      }
      const now = new Date().toISOString()
      const saved = sanitizeProject({
        ...project,
        createdAt: current?.createdAt ?? project.createdAt,
        revision: actualRevision + 1,
        updatedAt: now,
      })
      if (!project.secretPersistenceOptIn) {
        const backupStore = transaction.objectStore('migrationBackups')
        const backup = await requestResult(backupStore.get(project.id)) as { json: string } | undefined
        if (backup) {
          const original = JSON.parse(backup.json) as StoredProject
          const sanitizedBackup = sanitizeProject({ ...original, secretPersistenceOptIn: false })
          backupStore.put({
            ...backup,
            json: JSON.stringify({ ...sanitizedBackup, schemaVersion: original.schemaVersion }),
          })
        }
      }
      store.put(saved)
      await transactionDone(transaction)
      return saved
    } catch (error) {
      try {
        transaction.abort()
      } catch {
        // The transaction may already have completed or aborted.
      }
      throw normalizeError(error)
    } finally {
      database.close()
    }
  }

  async touchProject(id: string): Promise<void> {
    const database = await openDatabase()
    const transaction = database.transaction('projects', 'readwrite')
    try {
      const store = transaction.objectStore('projects')
      const current = await requestResult(store.get(id)) as StoredProject | undefined
      if (current) store.put({ ...current, lastOpenedAt: new Date().toISOString() })
      await transactionDone(transaction)
    } catch (error) {
      try {
        transaction.abort()
      } catch {
        // The transaction may already have completed or aborted.
      }
      throw normalizeError(error)
    } finally {
      database.close()
    }
  }

  async deleteProject(id: string): Promise<void> {
    const database = await openDatabase()
    const transaction = database.transaction(['projects', 'migrationBackups'], 'readwrite')
    try {
      transaction.objectStore('projects').delete(id)
      transaction.objectStore('migrationBackups').delete(id)
      await transactionDone(transaction)
    } catch (error) {
      try {
        transaction.abort()
      } catch {
        // The transaction may already have completed or aborted.
      }
      throw normalizeError(error)
    } finally {
      database.close()
    }
  }
}
