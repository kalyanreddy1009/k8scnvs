// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

const databaseName = 'k8scnvs-projects'

async function cleanDatabase(page: Page) {
  await page.goto('/src/persistence/projectRepository.ts')
  await page.evaluate((name) => new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name)
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error)
  }), databaseName)
}

function projectRecord() {
  return {
    schemaVersion: 2,
    id: 'project-one',
    name: 'Project one',
    revision: 0,
    createdAt: '2026-12-04T00:00:00.000Z',
    updatedAt: '2026-12-04T00:00:00.000Z',
    lastOpenedAt: '2026-12-04T00:00:00.000Z',
    secretPersistenceOptIn: false,
    activeVariantId: 'base',
    viewMode: 'design',
    variants: [{
      id: 'base', name: 'Base', activeFileId: 'secret', layout: {},
      files: [
        { id: 'secret', name: 'secret.yaml', source: 'apiVersion: v1\nkind: Secret\nmetadata:\n  name: credentials\nstringData:\n  password: private\n', savedSource: '', revision: 0, containsSecret: true },
        { id: 'pod', name: 'pod.yaml', source: 'apiVersion: v1\nkind: Pod\nmetadata:\n  name: safe\n', savedSource: '', revision: 0, containsSecret: false },
      ],
    }],
  }
}

test.beforeEach(async ({ page }) => {
  await cleanDatabase(page)
})

test('repository saves safe files and deletes stored Secret source when opt-in is revoked', async ({ page }) => {
  const result = await page.evaluate(async (project) => {
    const { ProjectRepository } = await import('/src/persistence/projectRepository.ts')
    const repository = new ProjectRepository()
    const first = await repository.saveProject(project, 0)
    const blocked = await repository.getProject(project.id)
    const optedIn = await repository.saveProject({ ...project, secretPersistenceOptIn: true }, first.revision)
    const withSecret = await repository.getProject(project.id)
    await repository.saveProject({ ...project, secretPersistenceOptIn: false }, optedIn.revision)
    const revoked = await repository.getProject(project.id)
    return { first, blocked, withSecret, revoked }
  }, projectRecord())

  expect(result.first.revision).toBe(1)
  expect(result.blocked.variants[0].files[0].source).toBeUndefined()
  expect(result.blocked.variants[0].files[0].secretSourceOmitted).toBe(true)
  expect(result.blocked.variants[0].files[1].source).toContain('kind: Pod')
  expect(result.withSecret.variants[0].files[0].source).toContain('private')
  expect(result.revoked.variants[0].files[0].source).toBeUndefined()
  expect(result.revoked.variants[0].files[1].source).toContain('kind: Pod')
})

test('repository omits YAML-escaped Secret source and still requires export confirmation', async ({ page }) => {
  const project = projectRecord()
  project.variants[0].files[0].source = String.raw`apiVersion: v1
kind: "Sec\u0072et"
metadata:
  name: dummy
data:
  token: PRIVATE_SENTINEL
`
  project.variants[0].files[0].savedSource = project.variants[0].files[0].source
  project.variants[0].files[0].containsSecret = false
  const result = await page.evaluate(async (input) => {
    const { ProjectRepository } = await import('/src/persistence/projectRepository.ts')
    const { projectContainsSecrets } = await import('/src/exporters/reports.ts')
    const repository = new ProjectRepository()
    await repository.saveProject(input, 0)
    const stored = await repository.getProject(input.id)
    return {
      file: stored.variants[0].files[0],
      stored,
      inputNeedsConfirmation: projectContainsSecrets(input),
      sanitizedExportNeedsConfirmation: projectContainsSecrets(stored),
    }
  }, project)

  expect(result.file.source).toBeUndefined()
  expect(result.file.savedSource).toBeUndefined()
  expect(result.file.secretSourceOmitted).toBe(true)
  expect(result.inputNeedsConfirmation).toBe(true)
  expect(result.sanitizedExportNeedsConfirmation).toBe(false)
  expect(JSON.stringify(result.stored)).not.toContain('PRIVATE_SENTINEL')
})

test('repository scrubs stale savedSource after a Secret-to-safe edit', async ({ page }) => {
  const result = await page.evaluate(async (project) => {
    const { ProjectRepository } = await import('/src/persistence/projectRepository.ts')
    const repository = new ProjectRepository()
    const file = project.variants[0].files[0]
    file.source = 'apiVersion: v1\nkind: Pod\nmetadata:\n  name: safe\n'
    file.containsSecret = false
    file.savedSource = 'apiVersion: v1\nkind: Secret\nmetadata:\n  name: credentials\nstringData:\n  password: PRIVATE_SENTINEL\n'
    await repository.saveProject(project, 0)
    return repository.getProject(project.id)
  }, projectRecord())

  const file = result.variants[0].files[0]
  expect(file.source).toContain('kind: Pod')
  expect(file.savedSource).toBeUndefined()
  expect(JSON.stringify(result)).not.toContain('PRIVATE_SENTINEL')
})

test('repository preserves an omitted-Secret tombstone after a hydrated empty file is saved again', async ({ page }) => {
  const result = await page.evaluate(async (project) => {
    const { ProjectRepository } = await import('/src/persistence/projectRepository.ts')
    const repository = new ProjectRepository()
    const first = await repository.saveProject(project, 0)
    const file = first.variants[0].files[0]
    file.source = ''
    file.savedSource = ''
    file.secretSourceOmitted = true
    file.containsSecret = true
    const second = await repository.saveProject({ ...first, name: 'Later save' }, first.revision)
    return second.variants[0].files[0]
  }, projectRecord())

  expect(result.source).toBeUndefined()
  expect(result.savedSource).toBeUndefined()
  expect(result.containsSecret).toBe(true)
  expect(result.secretSourceOmitted).toBe(true)
})

test('repository rejects a stale revision instead of overwriting newer data', async ({ page }) => {
  const result = await page.evaluate(async (project) => {
    const { ProjectRepository } = await import('/src/persistence/projectRepository.ts')
    const repository = new ProjectRepository()
    await repository.saveProject(project, 0)
    await repository.saveProject({ ...project, name: 'Newer name' }, 1)
    let conflict = ''
    try {
      await repository.saveProject({ ...project, name: 'Stale overwrite' }, 0)
    } catch (error) {
      conflict = error.kind
    }
    return { conflict, stored: await repository.getProject(project.id) }
  }, projectRecord())

  expect(result.conflict).toBe('conflict')
  expect(result.stored.name).toBe('Newer name')
})

test('repository migrates version 1 and keeps a readable backup', async ({ page }) => {
  const result = await page.evaluate(async (project) => {
    project.schemaVersion = 1
    project.viewMode = 'design'
    delete project.variants[0].layout
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('k8scnvs-projects', 1)
      request.onupgradeneeded = () => request.result.createObjectStore('projects', { keyPath: 'id' })
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    await new Promise((resolve, reject) => {
      const transaction = db.transaction('projects', 'readwrite')
      transaction.objectStore('projects').put(project)
      transaction.oncomplete = resolve
      transaction.onerror = () => reject(transaction.error)
    })
    db.close()

    const { ProjectRepository } = await import('/src/persistence/projectRepository.ts')
    const repository = new ProjectRepository()
    const migrated = await repository.getProject(project.id)
    const backupDb = await new Promise((resolve, reject) => {
      const request = indexedDB.open('k8scnvs-projects')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const backup = await new Promise((resolve, reject) => {
      const request = backupDb.transaction('migrationBackups').objectStore('migrationBackups').get(project.id)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    await repository.deleteProject(project.id)
    const deletedBackup = await new Promise((resolve, reject) => {
      const request = backupDb.transaction('migrationBackups').objectStore('migrationBackups').get(project.id)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    backupDb.close()
    return { migrated, backup, deletedBackup }
  }, projectRecord())

  expect(result.migrated.schemaVersion).toBe(2)
  expect(result.migrated.viewMode).toBe('application')
  expect(result.migrated.variants[0].layout).toEqual({})
  expect(JSON.parse(result.backup.json).schemaVersion).toBe(1)
  expect(JSON.parse(result.backup.json).viewMode).toBe('design')
  expect(JSON.parse(result.backup.json).variants[0].files[0].source).toBeUndefined()
  expect(result.backup.json).not.toContain('private')
  expect(result.migrated.variants[0].files[0].source).toBeUndefined()
  expect(result.deletedBackup).toBeUndefined()
})

test('repository sanitizes a migration backup when Secret opt-in is revoked', async ({ page }) => {
  const result = await page.evaluate(async (project) => {
    project.schemaVersion = 1
    project.secretPersistenceOptIn = true
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('k8scnvs-projects', 1)
      request.onupgradeneeded = () => request.result.createObjectStore('projects', { keyPath: 'id' })
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    await new Promise((resolve, reject) => {
      const transaction = db.transaction('projects', 'readwrite')
      transaction.objectStore('projects').put(project)
      transaction.oncomplete = resolve
      transaction.onerror = () => reject(transaction.error)
    })
    db.close()

    const { ProjectRepository } = await import('/src/persistence/projectRepository.ts')
    const repository = new ProjectRepository()
    const migrated = await repository.getProject(project.id)
    await repository.saveProject({ ...migrated, secretPersistenceOptIn: false }, migrated.revision)
    const backupDb = await new Promise((resolve, reject) => {
      const request = indexedDB.open('k8scnvs-projects')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const backup = await new Promise((resolve, reject) => {
      const request = backupDb.transaction('migrationBackups').objectStore('migrationBackups').get(project.id)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    backupDb.close()
    return backup
  }, projectRecord())

  expect(result.json).not.toContain('private')
  expect(JSON.parse(result.json).variants[0].files[0].source).toBeUndefined()
})

test('repository reports unavailable IndexedDB', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, 'indexedDB', { value: undefined }))
  await page.reload()
  const kind = await page.evaluate(async () => {
    const { ProjectRepository } = await import('/src/persistence/projectRepository.ts')
    try {
      await new ProjectRepository().listProjects()
      return ''
    } catch (error) {
      return error.kind
    }
  })
  expect(kind).toBe('unavailable')
})

test('repository reports quota errors', async ({ page }) => {
  await page.addInitScript(() => {
    IDBObjectStore.prototype.put = function () {
      throw new DOMException('Storage full for test', 'QuotaExceededError')
    }
  })
  await page.reload()
  const kind = await page.evaluate(async (project) => {
    const { ProjectRepository } = await import('/src/persistence/projectRepository.ts')
    try {
      await new ProjectRepository().saveProject(project, 0)
      return ''
    } catch (error) {
      return error.kind
    }
  }, projectRecord())
  expect(kind).toBe('quota')
})

test('repository reports blocked upgrades', async ({ page }) => {
  const kind = await page.evaluate(async () => {
    const blocking = await new Promise((resolve, reject) => {
      const request = indexedDB.open('k8scnvs-projects', 1)
      request.onupgradeneeded = () => request.result.createObjectStore('projects', { keyPath: 'id' })
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    window.blockingDatabase = blocking
    const { ProjectRepository } = await import('/src/persistence/projectRepository.ts')
    try {
      await new ProjectRepository().listProjects()
      return ''
    } catch (error) {
      return error.kind
    } finally {
      blocking.close()
    }
  })
  expect(kind).toBe('blocked')
})
