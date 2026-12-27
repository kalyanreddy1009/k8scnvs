// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import type { TestInfo } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { stringify } from 'yaml'
import { importManifest, openApp, settledViewport } from './helpers'

const PAIRS = 120
const NAMESPACES = 6
const CARDS = PAIRS * 2
const MAX_ELEMENTS_ZOOMED_OUT = 8000

/** 120 Deployments with one replica each and 120 Services, spread over six namespaces. */
function largeProjectSource(): string {
  const documents: string[] = []
  for (let index = 0; index < PAIRS; index += 1) {
    const suffix = String(index).padStart(3, '0')
    const name = `api-${suffix}`
    const namespace = `team-${index % NAMESPACES}`
    documents.push(stringify({
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      metadata: { name, namespace },
      spec: {
        replicas: 1,
        selector: { matchLabels: { app: name } },
        template: { metadata: { labels: { app: name } }, spec: { containers: [{ name: 'app', image: 'nginx:1.27' }] } },
      },
    }))
    documents.push(stringify({
      apiVersion: 'v1',
      kind: 'Service',
      metadata: { name: `svc-${suffix}`, namespace },
      spec: { selector: { app: name }, ports: [{ port: 80 }] },
    }))
  }
  return documents.join('---\n')
}

function writeLargeProject(testInfo: TestInfo): string {
  const path = testInfo.outputPath('large-project.yaml')
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, largeProjectSource())
  return path
}

/** Presses a zoom button until the diagram is in the wanted detail. */
async function stepZoom(page: Page, button: Locator, untilFar: boolean) {
  for (let step = 0; step < 10; step += 1) {
    const isFar = (await page.locator('.graph-canvas.is-far').count()) > 0
    if (isFar === untilFar) return
    await button.click()
    await settledViewport(page)
  }
}

test('a large project draws only the cards on screen, as names when zoomed out', async ({ page }, testInfo) => {
  test.slow()
  const lostLinks: string[] = []
  page.on('console', (message) => {
    if (message.text().includes('create edge')) lostLinks.push(message.text())
  })
  await openApp(page)
  await importManifest(page, writeLargeProject(testInfo))
  await page.getByRole('button', { name: 'Show everything at once' }).click({ timeout: 60_000 })
  const cards = page.locator('.react-flow__node')
  await expect(cards.first()).toBeVisible({ timeout: 60_000 })

  // Fit view leaves 240 cards above the far zoom, so zoom out until they become slabs.
  await page.getByRole('button', { name: 'Fit view' }).click()
  await settledViewport(page)
  await stepZoom(page, page.getByRole('button', { name: 'Zoom out' }), true)
  await expect(page.locator('.graph-canvas.is-far')).toHaveCount(1)
  await expect(page.locator('.resource-node.is-far').first()).toBeVisible()
  expect(await cards.count()).toBeLessThan(CARDS)
  expect(await page.evaluate(() => document.querySelectorAll('*').length)).toBeLessThan(MAX_ELEMENTS_ZOOMED_OUT)

  // Cards that come into view while zoomed out bring their links with them.
  const canvas = (await page.locator('.graph-canvas').boundingBox())!
  await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + 12)
  await page.mouse.down()
  await page.mouse.move(canvas.x + 40, canvas.y + 12, { steps: 8 })
  await page.mouse.up()
  await settledViewport(page)
  expect(await page.locator('.react-flow__edge').count()).toBeGreaterThan(0)
  expect(lostLinks).toEqual([])

  await stepZoom(page, page.getByRole('button', { name: 'Zoom in' }), false)
  await expect(page.locator('.graph-canvas.is-far')).toHaveCount(0)
  await expect(page.locator('.resource-node.is-far')).toHaveCount(0)
  expect(await cards.count()).toBeLessThan(CARDS / 2)

  await page.getByLabel('Search resources').fill('api-042')
  await page.getByRole('button', { name: /^api-042 Deployment/ }).click()
  const chosen = page.locator('.react-flow__node.selected')
  await expect(chosen.locator('.resource-node-name')).toHaveText('api-042')
  await expect(page.locator('.graph-canvas.is-far')).toHaveCount(0)
})

test('the sample project shows large names when zoomed out, and keeps its links', async ({ page }) => {
  await openApp(page)
  const links = await page.locator('.react-flow__edge').count()
  const zoomOut = page.getByRole('button', { name: 'Zoom out' })
  for (let step = 0; step < 15; step += 1) await zoomOut.click()
  await settledViewport(page)
  await expect(page.locator('.canvas-zoom')).toHaveText('20%')
  await expect(page.locator('.resource-node.is-far .far-name')).toHaveCount(6)
  await expect(page.locator('.react-flow__edge')).toHaveCount(links)
})
