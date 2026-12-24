// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { openApp, replaceInEditor } from './helpers'

async function freshProject(page: Page) {
  await openApp(page)
  await expect(page.locator('.persistence-status')).toHaveText('Saved locally')
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase('k8scnvs-projects')
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error)
  }))
  await page.reload()
  await expect(page.locator('.monaco-editor :is(.native-edit-context, textarea.inputarea)')).toBeAttached()
  await expect(page.locator('.persistence-status')).toHaveText('Saved locally')
}

async function openProjects(page: Page) {
  await page.getByRole('button', { name: 'Manage saved projects' }).click()
  await expect(page.getByRole('dialog', { name: 'Saved projects' })).toBeVisible()
}

async function closeProjects(page: Page) {
  await page.getByRole('button', { name: 'Close saved projects' }).click()
}

async function renameCurrent(page: Page, name: string, expectedStatus = 'Saved locally') {
  await openProjects(page)
  await page.getByLabel('Project name').fill(name)
  await page.getByRole('button', { name: 'Rename current project' }).click()
  await closeProjects(page)
  await expect(page.locator('.project-name')).toHaveText(name)
  await expect(page.locator('.persistence-status')).toHaveText(expectedStatus)
}

async function storedProject(page: Page) {
  return page.evaluate(async () => {
    const { ProjectRepository } = await import('/src/persistence/projectRepository.ts')
    const repository = new ProjectRepository()
    const projects = await repository.listProjects()
    return projects.length ? repository.getProject(projects[0]!.id) : null
  })
}

test('projects, variants, reload, reopen, delete, and saved layouts persist', async ({ page }) => {
  await freshProject(page)
  await renameCurrent(page, 'Demo')
  await openProjects(page)
  await page.getByLabel('New variant name').fill('Experiment')
  await page.getByRole('button', { name: 'Create variant' }).click()
  await closeProjects(page)
  await replaceInEditor(page, 'replicas: 3', 'replicas: 1')
  await expect(page.locator('.resource-counts')).toContainText('2 expected')

  await openProjects(page)
  await page.getByRole('button', { name: 'Base', exact: true }).click()
  await closeProjects(page)
  await expect(page.locator('.resource-counts')).toContainText('4 expected')
  await openProjects(page)
  await page.getByRole('button', { name: 'Experiment', exact: true }).click()
  await closeProjects(page)
  await expect(page.locator('.resource-counts')).toContainText('2 expected')

  const firstNode = page.locator('.react-flow__node').first()
  const box = await firstNode.boundingBox()
  await page.mouse.move(box!.x + 80, box!.y + 30)
  await page.mouse.down()
  await page.mouse.move(box!.x + 160, box!.y + 90, { steps: 6 })
  await page.mouse.up()
  const savedTransform = await firstNode.evaluate((element) => element.style.transform)
  const draggedNodeId = await firstNode.getAttribute('data-id')
  const expectedX = Number(/translate\(([-\d.]+)px/.exec(savedTransform)?.[1])
  await expect.poll(async () => {
    const stored = await storedProject(page)
    const variant = stored.variants.find((candidate) => candidate.id === stored.activeVariantId)
    return variant.layout[draggedNodeId!]?.x
  }).toBeCloseTo(expectedX, 2)

  const leaveWarning = await page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    return event.defaultPrevented
  })
  expect(leaveWarning).toBe(false)

  await page.reload()
  await expect(page.locator('.project-name')).toHaveText('Demo')
  await expect(page.locator('.resource-counts')).toContainText('2 expected')
  await expect(page.locator('.persistence-status')).toHaveText('Saved locally')
  await expect.poll(() => page.locator('.react-flow__node').first().evaluate((element) => element.style.transform)).toBe(savedTransform)
  expect((await storedProject(page)).viewMode).toBe('application')

  await openProjects(page)
  await page.getByLabel('Project name').fill('Second')
  await page.getByRole('button', { name: 'Create new project' }).click()
  await expect(page.locator('.project-name')).toHaveText('Second')
  await openProjects(page)
  await page.getByRole('button', { name: 'Open Demo', exact: true }).click()
  await expect(page.locator('.project-name')).toHaveText('Demo')
  await expect(page.locator('.resource-counts')).toContainText('2 expected')

  await openProjects(page)
  page.once('dialog', (dialog) => dialog.accept())
  await page.getByRole('button', { name: 'Delete Second', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Open Second', exact: true })).toHaveCount(0)
})

interface HeldLayoutWindow extends Window {
  holdLayout?: boolean
  heldLayouts?: (() => void)[]
  layoutReplies?: number
}

// Holds layout worker requests so a drag can overlap a pending layout without relying on timing.
async function installLayoutHold(page: Page) {
  await page.addInitScript(() => {
    const target = window as HeldLayoutWindow
    const NativeWorker = window.Worker
    window.Worker = class extends NativeWorker {
      private readonly isLayout: boolean
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options)
        this.isLayout = String(url).includes('layout.worker')
        if (this.isLayout) this.addEventListener('message', () => { target.layoutReplies = (target.layoutReplies ?? 0) + 1 })
      }
      postMessage(message: unknown) {
        if (!this.isLayout || !target.holdLayout) return super.postMessage(message)
        target.heldLayouts = [...(target.heldLayouts ?? []), () => super.postMessage(message)]
      }
    }
  })
}

async function holdLayouts(page: Page) {
  await page.evaluate(() => { (window as HeldLayoutWindow).holdLayout = true })
}

const heldLayoutCount = (page: Page) => page.evaluate(() => (window as HeldLayoutWindow).heldLayouts?.length ?? 0)

// Resolves once the worker has replied; the app saves the layout in the same task as that reply.
async function releaseLayout(page: Page) {
  const repliesBefore = await page.evaluate(() => {
    const target = window as HeldLayoutWindow
    const replies = target.layoutReplies ?? 0
    target.holdLayout = false
    for (const release of target.heldLayouts ?? []) release()
    target.heldLayouts = []
    return replies
  })
  await expect.poll(() => page.evaluate(() => (window as HeldLayoutWindow).layoutReplies ?? 0)).toBeGreaterThan(repliesBefore)
  await page.evaluate(() => new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  }))
}

async function nodeX(page: Page, nodeId: string) {
  const transform = await page.locator(`.react-flow__node[data-id="${nodeId}"]`)
    .evaluate((element) => (element as HTMLElement).style.transform)
  return Number(/translate\(([-\d.]+)px/.exec(transform)?.[1])
}

async function startDrag(page: Page) {
  const node = page.locator('.react-flow__node').first()
  const nodeId = (await node.getAttribute('data-id'))!
  const startX = await nodeX(page, nodeId)
  const box = (await node.boundingBox())!
  await page.mouse.move(box.x + 80, box.y + 30)
  await page.mouse.down()
  await page.mouse.move(box.x + 160, box.y + 90, { steps: 6 })
  await expect.poll(() => nodeX(page, nodeId)).toBeGreaterThan(startX + 20)
  return { nodeId, startX }
}

async function expectDragKept(page: Page, { nodeId, startX }: { nodeId: string; startX: number }) {
  const finalX = await nodeX(page, nodeId)
  expect(finalX).toBeGreaterThan(startX + 20)
  await expect.poll(async () => {
    const stored = await storedProject(page)
    return stored?.variants.find((variant) => variant.id === stored.activeVariantId)?.layout[nodeId]?.x
  }).toBeCloseTo(finalX, 2)
}

for (const timing of ['after the drop', 'during the drag'] as const) {
  test(`a drag is kept when a pending layout finishes ${timing}`, async ({ page }) => {
    await installLayoutHold(page)
    await freshProject(page)
    await openProjects(page)
    await page.getByLabel('New variant name').fill('Experiment')
    await page.getByRole('button', { name: 'Create variant' }).click()
    await closeProjects(page)
    await expect(page.locator('.react-flow__node').first()).toBeVisible()
    await page.waitForTimeout(1_000)

    await holdLayouts(page)
    await openProjects(page)
    await page.getByRole('button', { name: 'Base', exact: true }).click()
    await closeProjects(page)
    await expect.poll(() => heldLayoutCount(page)).toBeGreaterThan(0)

    const drag = await startDrag(page)
    if (timing === 'during the drag') await releaseLayout(page)
    await page.mouse.up()
    if (timing === 'after the drop') await releaseLayout(page)
    await expectDragKept(page, drag)
  })
}

test('a drag is kept when resources change while Auto layout is pending', async ({ page }) => {
  await installLayoutHold(page)
  await freshProject(page)
  await expect(page.locator('.react-flow__node').first()).toBeVisible()
  await page.waitForTimeout(1_000)

  await holdLayouts(page)
  await page.getByRole('button', { name: 'Auto layout' }).click()
  await expect.poll(() => heldLayoutCount(page)).toBeGreaterThan(0)
  const drag = await startDrag(page)
  await page.mouse.up()

  const pending = await heldLayoutCount(page)
  await replaceInEditor(page, 'replicas: 3', 'replicas: 1')
  await expect(page.locator('.resource-counts')).toContainText('2 expected')
  await expect.poll(() => heldLayoutCount(page)).toBeGreaterThan(pending)
  await releaseLayout(page)
  await expectDragKept(page, drag)
})

test('arrow-key moves are saved and survive a reload', async ({ page }) => {
  await freshProject(page)
  const node = page.locator('.react-flow__node').first()
  await expect(node).toBeVisible()
  await page.waitForTimeout(1_000)
  const nodeId = (await node.getAttribute('data-id'))!
  const startX = await nodeX(page, nodeId)

  await node.focus()
  await page.keyboard.press('Enter')
  await expect(node).toHaveClass(/selected/)
  for (let press = 0; press < 6; press += 1) await page.keyboard.press('Shift+ArrowRight')

  await expectDragKept(page, { nodeId, startX })
  const movedX = await nodeX(page, nodeId)
  await expect(page.locator('.persistence-status')).toHaveText('Saved locally')
  await page.reload()
  await expect(page.locator('.react-flow__node').first()).toBeVisible()
  await expect.poll(() => nodeX(page, nodeId)).toBeCloseTo(movedX, 2)
})

test('Secret files stay not saved, other files persist, and revocation deletes stored source', async ({ page }) => {
  await freshProject(page)
  const secret = 'apiVersion: v1\nkind: Secret\nmetadata:\n  name: credentials\nstringData:\n  password: private\n'
  await page.getByLabel('Choose a YAML manifest to import').setInputFiles({
    name: 'secret.yaml', mimeType: 'application/yaml', buffer: Buffer.from(secret),
  })
  await expect(page.locator('.persistence-status')).toHaveText('Not saved')
  await expect(page.getByRole('tab', { name: /secret\.yaml/ })).toContainText('Not saved')
  await page.getByRole('button', { name: 'New YAML file' }).click()
  await replaceInEditor(page, '# New manifest', 'apiVersion: v1\nkind: Pod\nmetadata:\n  name: safe\n')
  await expect(page.locator('.persistence-status')).toHaveText('Not saved')

  await expect.poll(async () => {
    const project = await storedProject(page)
    return project.variants[0].files.find((file) => file.name === 'manifests/untitled-1.yaml')?.source ?? ''
  }).toContain('kind: Pod')
  let stored = await storedProject(page)
  const files = stored.variants[0].files
  expect(files.find((file) => file.name === 'secret.yaml').source).toBeUndefined()
  expect(files.find((file) => file.name === 'manifests/untitled-1.yaml').source).toContain('kind: Pod')
  const prevented = await page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    return event.defaultPrevented
  })
  expect(prevented).toBe(true)

  await openProjects(page)
  page.once('dialog', (dialog) => dialog.accept())
  await page.getByLabel('Persist raw Secret source').check()
  await expect(page.locator('.persistence-status')).toHaveText('Saved locally')
  stored = await storedProject(page)
  expect(stored.variants[0].files.find((file) => file.name === 'secret.yaml').source).toContain('private')

  page.once('dialog', (dialog) => dialog.accept())
  await page.getByLabel('Persist raw Secret source').uncheck()
  await expect(page.locator('.persistence-status')).toHaveText('Not saved')
  stored = await storedProject(page)
  expect(stored.variants[0].files.find((file) => file.name === 'secret.yaml').source).toBeUndefined()
  expect(stored.variants[0].files.find((file) => file.name === 'manifests/untitled-1.yaml').source).toContain('kind: Pod')
})

test('cancelling a project switch preserves blocked Secret source in memory', async ({ page }) => {
  await freshProject(page)
  const secret = 'apiVersion: v1\nkind: Secret\nmetadata:\n  name: credentials\nstringData:\n  password: private\n'
  await page.getByLabel('Choose a YAML manifest to import').setInputFiles({
    name: 'secret.yaml', mimeType: 'application/yaml', buffer: Buffer.from(secret),
  })
  await expect(page.locator('.persistence-status')).toHaveText('Not saved')
  await openProjects(page)
  await page.getByLabel('Project name').fill('Another project')
  page.once('dialog', (dialog) => dialog.dismiss())
  await page.getByRole('button', { name: 'Create new project' }).click()
  await expect(page.locator('.project-name')).toHaveText('Boutique storefront')
  const source = await page.evaluate(async () => {
    const { useWorkspaceStore } = await import('/src/store/workspace.ts')
    return useWorkspaceStore.getState().source
  })
  expect(source).toContain('private')
  await expect(page.locator('.persistence-status')).toHaveText('Not saved')
})

test('edits made during initialization are not replaced by the loaded project', async ({ page }) => {
  await freshProject(page)
  const seeded = await storedProject(page)
  const result = await page.evaluate(async () => {
    const { createWorkspaceStore } = await import('/src/store/workspace.ts')
    const store = createWorkspaceStore('apiVersion: v1\nkind: Pod\nmetadata:\n  name: initial\n', 'initial.yaml', { persistence: true })
    const pending = store.getState().initializePersistence()
    store.getState().setSource('apiVersion: v1\nkind: Pod\nmetadata:\n  name: edited-during-load\n')
    await pending
    const state = store.getState()
    const { ProjectRepository } = await import('/src/persistence/projectRepository.ts')
    const saved = await new ProjectRepository().getProject(state.projectId)
    return {
      projectId: state.projectId,
      source: state.source,
      savedSource: saved.variants[0].files[0].source,
      status: state.persistenceStatus,
    }
  })

  expect(result.projectId).not.toBe(seeded.id)
  expect(result.source).toContain('edited-during-load')
  expect(result.savedSource).toContain('edited-during-load')
  expect(result.source).not.toContain('Storefront configuration')
  expect(['saved', 'not-saved']).toContain(result.status)
})

test('a saved edit is not called unsaved after a reload', async ({ page }) => {
  await freshProject(page)
  const result = await page.evaluate(async () => {
    const { createWorkspaceStore } = await import('/src/store/workspace.ts')
    const editing = createWorkspaceStore('apiVersion: v1\nkind: Pod\nmetadata:\n  name: before\n', 'pod.yaml', { persistence: true })
    await editing.getState().createProject('Edited once')
    const edited = 'apiVersion: v1\nkind: Pod\nmetadata:\n  name: after\n'
    editing.getState().setSource(edited)
    await editing.getState().persistNow()

    const reloaded = createWorkspaceStore('', 'pod.yaml', { persistence: true })
    await reloaded.getState().openProject(editing.getState().projectId)
    const state = reloaded.getState()
    return { restored: state.source === edited, dirty: state.dirty, status: state.persistenceStatus }
  })

  expect(result).toEqual({ restored: true, dirty: false, status: 'saved' })
})

test('choosing a view during initialization still opens the saved project', async ({ page }) => {
  // An empty page: the app would save a project of its own, which could become the latest one.
  await page.route('**/blank', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>blank</title>' }))
  await page.goto('/blank')
  const result = await page.evaluate(async () => {
    const { createWorkspaceStore } = await import('/src/store/workspace.ts')
    const earlier = createWorkspaceStore('', 'initial.yaml', { persistence: true })
    await earlier.getState().createProject('Mine')
    const store = createWorkspaceStore('apiVersion: v1\nkind: Pod\nmetadata:\n  name: initial\n', 'initial.yaml', { persistence: true })
    const pending = store.getState().initializePersistence()
    store.getState().setViewMode('network')
    await pending
    const state = store.getState()
    const { ProjectRepository } = await import('/src/persistence/projectRepository.ts')
    const saved = await new ProjectRepository().getProject(state.projectId)
    return { sameProject: state.projectId === earlier.getState().projectId, viewMode: state.viewMode, savedView: saved.viewMode, status: state.persistenceStatus }
  })

  expect(result).toEqual({ sameProject: true, viewMode: 'network', savedView: 'network', status: 'saved' })
})

test('layout edits made during initialization are not replaced by hydration', async ({ page }) => {
  await freshProject(page)
  const result = await page.evaluate(async () => {
    const { createWorkspaceStore } = await import('/src/store/workspace.ts')
    const store = createWorkspaceStore('apiVersion: v1\nkind: Pod\nmetadata:\n  name: initial\n', 'initial.yaml', { persistence: true })
    const pending = store.getState().initializePersistence()
    store.getState().saveLayout({ '/Pod/default/initial': { x: 987, y: 654 } })
    await pending
    const state = store.getState()
    const { ProjectRepository } = await import('/src/persistence/projectRepository.ts')
    const saved = await new ProjectRepository().getProject(state.projectId)
    return {
      layout: state.layout,
      savedLayout: saved.variants[0].layout,
    }
  })

  expect(result.layout['/Pod/default/initial']).toEqual({ x: 987, y: 654 })
  expect(result.savedLayout['/Pod/default/initial']).toEqual({ x: 987, y: 654 })
})

test('a second tab cannot silently overwrite a newer saved revision', async ({ page }) => {
  const pageErrors: string[] = []
  page.on('pageerror', (error) => pageErrors.push(error.message))
  await freshProject(page)
  const second = await page.context().newPage()
  second.on('pageerror', (error) => pageErrors.push(error.message))
  await second.goto('/')
  await expect(second.locator('.persistence-status')).toHaveText('Saved locally')
  await renameCurrent(page, 'Newer name')
  await expect.poll(async () => (await storedProject(page)).name).toBe('Newer name')
  await renameCurrent(second, 'Stale name', 'Save conflict')
  await expect(second.locator('.persistence-status')).toHaveText('Save conflict')
  expect((await storedProject(page)).name).toBe('Newer name')
  expect(pageErrors).toEqual([])
})

test('quota failure keeps the graph and leave-page warning', async ({ page }) => {
  await page.addInitScript(() => {
    IDBObjectStore.prototype.put = function () {
      throw new DOMException('Storage full for test', 'QuotaExceededError')
    }
  })
  await openApp(page)
  await expect(page.locator('.persistence-status')).toHaveText('Storage unavailable')
  await expect(page.locator('.react-flow__node')).toHaveCount(6)
  const prevented = await page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    return event.defaultPrevented
  })
  expect(prevented).toBe(true)
})

test('unavailable IndexedDB is explicit and non-destructive', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, 'indexedDB', { value: undefined }))
  await openApp(page)
  await expect(page.locator('.persistence-status')).toHaveText('Storage unavailable')
  await expect(page.locator('.react-flow__node')).toHaveCount(6)
  await expect(page.getByRole('tab', { name: /app\.yaml/ })).toContainText('Not saved')
})
