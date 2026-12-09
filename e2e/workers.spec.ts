// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { stringify } from 'yaml'
import { openApp } from './helpers'

function largeSource(): string {
  const items = Array.from({ length: 500 }, (_, index) => ({
    apiVersion: 'v1', kind: 'Pod', metadata: { name: `old-${index}` },
    spec: { containers: [{ name: 'app', image: 'nginx:1.27' }] },
  }))
  return Array.from({ length: 5 }, (_, index) => stringify({
    apiVersion: 'v1', kind: 'List', items: items.slice(index * 100, index * 100 + 100),
  })).join('---\n')
}

test('obsolete analysis workers terminate and cannot replace the latest source', async ({ page }) => {
  await page.addInitScript(() => {
    const stats = { created: 0, terminated: 0, urls: [] as string[] }
    window.__workerStats = stats
    const NativeWorker = window.Worker
    window.Worker = class extends NativeWorker {
      constructor(...args) {
        super(...args)
        stats.created += 1
        stats.urls.push(String(args[0]))
      }
      terminate() {
        stats.terminated += 1
        return super.terminate()
      }
    }
  })
  await openApp(page)
  await page.evaluate(async (large) => {
    const { useWorkspaceStore } = await import('/src/store/workspace.ts')
    useWorkspaceStore.getState().importFiles([{ fileName: 'large.yaml', source: large }])
    useWorkspaceStore.getState().analyzeNow()
    useWorkspaceStore.getState().setSource('apiVersion: v1\nkind: Pod\nmetadata:\n  name: latest\nspec:\n  containers: []\n')
    useWorkspaceStore.getState().analyzeNow()
  }, largeSource())

  await expect(page.locator('.react-flow__node')).toHaveCount(1)
  await expect(page.locator('.react-flow__node')).toContainText('latest')
  const stats = await page.evaluate(() => window.__workerStats)
  expect(stats.urls.some((url) => url.includes('analysis.worker'))).toBe(true)
  expect(stats.terminated).toBeGreaterThan(0)
})

test('Monaco worker failure recovers without an unhandled browser error', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.addInitScript(() => {
    window.__monacoWorkerErrors = 0
    const NativeWorker = window.Worker
    window.Worker = class extends NativeWorker {
      constructor(...args) {
        super(...args)
        if (!window.__failMonacoWorker) return
        window.__monacoWorkerErrors += 1
        setTimeout(() => this.dispatchEvent(new Event('error', { cancelable: true })), 0)
      }
    }
  })
  await openApp(page)

  await page.evaluate(() => {
    window.__failMonacoWorker = true
    const worker = globalThis.MonacoEnvironment.getWorker('editorWorkerService', 'yaml')
    setTimeout(() => worker.terminate(), 100)
  })
  await page.waitForTimeout(500)
  expect(await page.evaluate(() => window.__monacoWorkerErrors)).toBe(1)
  expect(errors).toEqual([])
})

for (const workerName of ['analysis.worker', 'layout.worker']) {
  test(`${workerName} failure recovers without an unhandled browser error`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route(`**/${workerName}*`, (route) => route.abort())
    await openApp(page)

    await expect(page.locator('.react-flow__node')).toHaveCount(6)
    await expect(page.getByText('storefront', { exact: true }).first()).toBeVisible()
    await page.waitForTimeout(500)
    expect(errors).toEqual([])
  })
}
