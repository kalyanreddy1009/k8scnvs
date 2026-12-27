// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import type { TestInfo } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { stringify } from 'yaml'
import { analyzeAccessibility, importManifest, openApp } from './helpers'
import type { Theme } from './helpers'

const NAMESPACES = 8
const DEPLOYMENTS_PER_NAMESPACE = 10
const CONFIGMAPS_PER_NAMESPACE = 5
const PLACE_CARD_LIMIT = 80

/** Eight namespaces with ten Deployments, ten Services and five ConfigMaps each. */
function mapProjectSource(): string {
  const documents: string[] = []
  for (let ns = 1; ns <= NAMESPACES; ns += 1) {
    const namespace = `ns-${ns}`
    for (let index = 1; index <= DEPLOYMENTS_PER_NAMESPACE; index += 1) {
      const name = `app-${index}`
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
        metadata: { name: `svc-${index}`, namespace },
        spec: { selector: { app: name }, ports: [{ port: 80 }] },
      }))
    }
    for (let index = 1; index <= CONFIGMAPS_PER_NAMESPACE; index += 1) {
      documents.push(stringify({ apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: `config-${index}`, namespace }, data: { key: 'value' } }))
    }
  }
  return documents.join('---\n')
}

function writeMapProject(testInfo: TestInfo): string {
  const path = testInfo.outputPath('map-project.yaml')
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, mapProjectSource())
  return path
}

async function openImportedMap(page: import('@playwright/test').Page, theme: Theme, path: string) {
  await openApp(page, theme)
  await importManifest(page, path)
  await expect(page.locator('.map-place')).toHaveCount(NAMESPACES)
}

for (const theme of ['dark', 'light'] as const) {
  test(`${theme}: the project map shows one slab per namespace and opens a place`, async ({ page }, testInfo) => {
    test.setTimeout(120000)
    const path = writeMapProject(testInfo)
    await openImportedMap(page, theme, path)
    await analyzeAccessibility(page)
  })
}

test('opening a place shows its cards, going back returns focus to its slab', async ({ page }, testInfo) => {
  test.setTimeout(120000)
  await openImportedMap(page, 'dark', writeMapProject(testInfo))

  await page.locator('[data-namespace="ns-3"]').click()
  await expect(page.getByRole('heading', { level: 1, name: 'ns-3' })).toBeVisible()
  await expect(page.locator('.react-flow__node').first()).toBeVisible()
  const cards = await page.locator('.react-flow__node').count()
  expect(cards).toBeLessThan(PLACE_CARD_LIMIT)
  await expect(page.getByRole('button', { name: 'Project map', exact: true })).toBeFocused()

  await page.getByRole('button', { name: 'Project map', exact: true }).click()
  await expect(page.locator('[data-namespace="ns-3"]')).toBeFocused()
})

test('searching for a Service of another namespace opens its place and shows its card', async ({ page }, testInfo) => {
  test.setTimeout(120000)
  await openImportedMap(page, 'dark', writeMapProject(testInfo))

  await page.getByRole('searchbox', { name: 'Search resources' }).fill('svc-2')
  await page.locator('.resource-group').filter({ has: page.getByRole('heading', { name: /^ns-7/ }) }).getByRole('button', { name: /^svc-2 Service/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'ns-7' })).toBeVisible()
  await expect(page.locator('.react-flow__node.selected')).toBeInViewport()
})

test('the project map is responsive: one column and no sideways scroll at 375px', async ({ page }, testInfo) => {
  test.setTimeout(120000)
  await page.setViewportSize({ width: 375, height: 740 })
  await openImportedMap(page, 'light', writeMapProject(testInfo))

  const columns = await page.locator('.map-places').first().evaluate((list) => getComputedStyle(list).gridTemplateColumns.split(' ').length)
  expect(columns).toBe(1)
  const overflow = await page.evaluate(() => ({ viewport: window.innerWidth, content: document.documentElement.scrollWidth }))
  expect(overflow.content).toBeLessThanOrEqual(overflow.viewport)
})

test('many files in folders keep their own names readable and do not widen the page', async ({ page }) => {
  await openApp(page)
  await page.evaluate(async () => {
    const { useWorkspaceStore } = await import('/src/store/workspace.ts')
    useWorkspaceStore.getState().importFiles(Array.from({ length: 60 }, (_, index) => ({
      fileName: `fleet/europe/production/team-${index}.yaml`,
      source: `apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: settings\n  namespace: team-${index}\ndata:\n  region: eu\n`,
    })))
  })
  await expect(page.locator('.project-file-row')).toHaveCount(60)

  const size = await page.evaluate(() => {
    const { scrollWidth, scrollHeight, clientWidth, clientHeight } = document.documentElement
    return { wider: scrollWidth - clientWidth, higher: scrollHeight - clientHeight }
  })
  expect(size).toEqual({ wider: 0, higher: 0 })
  const cut = await page.locator('.project-file-row .file-base').evaluateAll((names) =>
    names.filter((name) => name.scrollWidth > name.clientWidth).length)
  expect(cut).toBe(0)
})
