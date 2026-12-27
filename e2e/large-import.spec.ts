// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { stringify } from 'yaml'
import { openApp, settledViewport } from './helpers'

const POD_COUNT = 400
const LAST_POD = `pod-${POD_COUNT - 1}`

/** Pods in Lists of 100, the most a single document may hold in this workload. */
function podSource(count: number): string {
  const pods = Array.from({ length: count }, (_, index) => ({
    apiVersion: 'v1', kind: 'Pod', metadata: { name: `pod-${String(index).padStart(3, '0')}`, namespace: 'shop' },
    spec: { containers: [{ name: 'app', image: 'nginx:1.27' }] },
  }))
  return Array.from({ length: Math.ceil(count / 100) }, (_, index) => stringify({
    apiVersion: 'v1', kind: 'List', items: pods.slice(index * 100, index * 100 + 100),
  })).join('---\n')
}

/** Every card of the diagram. The canvas itself holds only those on screen; the minimap holds all. */
const cards = (page: Page) => page.locator('.react-flow__minimap-node')

const savedPositions = (page: Page) => page.evaluate(async () => {
  const { useWorkspaceStore } = await import('/src/store/workspace.ts')
  return useWorkspaceStore.getState().layout
})

/** Imports the pods. An interruption runs in the page while part of the cards is drawn, which is too short for a test step. */
async function importPods(page: Page, interruption?: 'filter' | 'select') {
  await page.evaluate(async ({ source, last, total, action }) => {
    const { useWorkspaceStore } = await import('/src/store/workspace.ts')
    useWorkspaceStore.getState().importFiles([{ fileName: 'large.yaml', source }])
    if (!action) return
    const deadline = performance.now() + 30_000
    await new Promise<void>((resolve, reject) => {
      const check = () => {
        const drawn = document.querySelectorAll('.react-flow__minimap-node').length
        if (drawn >= 40 && drawn < total / 2) resolve()
        else if (performance.now() > deadline) reject(new Error('The import was never seen partly drawn.'))
        else requestAnimationFrame(check)
      }
      requestAnimationFrame(check)
    })
    if (action === 'filter') {
      const input = document.querySelector<HTMLInputElement>('input[aria-label="Filter graph resources"]')!
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'pod-3')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      return
    }
    const node = useWorkspaceStore.getState().currentAnalysis!.graph.nodes.find((candidate) => candidate.name === last)!
    if (document.querySelector(`.react-flow__node[data-id="${CSS.escape(node.id)}"]`)) throw new Error('The card is already drawn.')
    useWorkspaceStore.getState().selectNode(node.id)
  }, { source: podSource(POD_COUNT), last: LAST_POD, total: POD_COUNT, action: interruption })
}

test('a filter typed while a large import is still being drawn does not scatter the cards', async ({ page, browser }) => {
  test.slow()
  const other = await browser.newPage()
  await openApp(other)
  await importPods(other)
  await expect.poll(async () => Object.keys(await savedPositions(other)).length, { timeout: 60_000 }).toBe(POD_COUNT)
  const undisturbed = await savedPositions(other)
  await other.close()

  await openApp(page)
  await importPods(page, 'filter')
  await expect(cards(page)).toHaveCount(100)
  const fitted = await settledViewport(page)
  await page.getByRole('button', { name: 'Fit view' }).click()
  expect(await settledViewport(page)).toBe(fitted)
  await page.getByLabel('Filter graph resources').fill('')
  await expect(cards(page)).toHaveCount(POD_COUNT, { timeout: 60_000 })

  await expect.poll(() => savedPositions(page)).toEqual(undisturbed)
})

test('importing a newer version of the files arranges the diagram again', async ({ page }) => {
  await openApp(page)
  const importManifest = (names: string[]) => page.evaluate(async (source) => {
    const { useWorkspaceStore } = await import('/src/store/workspace.ts')
    useWorkspaceStore.getState().importFiles([{ fileName: 'app.yaml', source }])
  }, names.map((name) => `apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: ${name}\n  namespace: shop\n`).join('---\n'))
  const settled = async (count: number) => {
    await expect(cards(page)).toHaveCount(count)
    await expect.poll(async () => Object.keys(await savedPositions(page)).length).toBe(count)
    return savedPositions(page)
  }
  await importManifest(['first'])
  await settled(1)
  await importManifest(['first', 'second', 'third'])
  const reimported = await settled(3)

  await page.getByRole('button', { name: 'Auto layout' }).click()
  await page.waitForTimeout(1000)

  expect(await savedPositions(page)).toEqual(reimported)
})

test('a resource chosen before its card is drawn is the only one selected', async ({ page }) => {
  test.slow()
  await openApp(page)
  await importPods(page, 'select')
  await expect(cards(page)).toHaveCount(POD_COUNT, { timeout: 60_000 })

  await expect(page.locator('.resource-node.selected')).toHaveCount(1)
  await expect(page.locator('.resource-node.selected')).toContainText(LAST_POD)
})
