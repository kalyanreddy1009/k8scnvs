// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { analyzeAccessibility, openApp } from './helpers'

// A visitor who has been here before, but has never seen the guide.
test.use({
  storageState: { cookies: [], origins: [{ origin: 'http://127.0.0.1:5173', localStorage: [{ name: 'k8scnvs-welcomed', value: '1' }] }] },
})

const guide = (page: import('@playwright/test').Page) => page.locator('.studio-guide')
const guideText = (page: import('@playwright/test').Page) => page.locator('.studio-guide-text')

async function typeInEditor(page: import('@playwright/test').Page) {
  await page.locator('.monaco-editor .view-line').first().click()
  await page.keyboard.press('End')
  await page.keyboard.type('\n# checked by the guide')
}

test('typing in the editor moves the guide on', async ({ page }) => {
  await openApp(page)
  await expect(guideText(page)).toHaveText(/Change a value in the YAML/)
  await typeInEditor(page)
  await expect(guideText(page)).toHaveText(/Pick a card to light up/)
  await expect(page.getByRole('button', { name: 'Show me' })).toBeVisible()
})

test('Show me selects a card', async ({ page }) => {
  await openApp(page)
  await typeInEditor(page)
  await page.getByRole('button', { name: 'Show me' }).click()
  await expect(page.getByRole('complementary', { name: 'Selection inspector' })).toBeVisible()
  await expect(guideText(page)).toHaveText(/Try a what-if/)
})

test('Hide keeps the guide hidden after a reload', async ({ page }) => {
  await openApp(page)
  await page.getByRole('button', { name: 'Hide guide' }).click()
  await expect(guide(page)).toHaveCount(0)
  await page.reload()
  await openApp(page)
  await expect(guide(page)).toHaveCount(0)
})

test('the guide can be closed from the keyboard and focus stays in the Studio', async ({ page }) => {
  await openApp(page)
  await page.getByRole('button', { name: 'Hide guide' }).focus()
  await page.keyboard.press('Enter')
  await expect(guide(page)).toHaveCount(0)
  await expect(page.locator('main.workbench')).toBeFocused()
})

test('Show the guide from the palette brings back step 1 in the Studio, from the Simulation Lab', async ({ page }) => {
  await openApp(page)
  await page.getByRole('button', { name: 'Hide guide' }).click()
  await page.getByRole('button', { name: 'Simulation Lab', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Simulation Lab', exact: true })).toBeVisible()
  await page.getByRole('button', { name: /^Search (Ctrl\+|⌘)K$/ }).click()
  await page.locator('.palette-search input').fill('show the guide')
  await page.getByRole('option', { name: /Show the guide/ }).first().click()
  await expect(page.locator('.monaco-editor')).toBeVisible()
  await expect(guideText(page)).toHaveText(/Change a value in the YAML/)
})

test('Show the guide from the palette brings back step 1 inside the Studio', async ({ page }) => {
  await openApp(page)
  await typeInEditor(page)
  await expect(guideText(page)).toHaveText(/Pick a card/)
  await page.getByRole('button', { name: 'Hide guide' }).click()
  await expect(guide(page)).toHaveCount(0)
  await page.getByRole('button', { name: /^Search (Ctrl\+|⌘)K$/ }).click()
  await page.locator('.palette-search input').fill('show the guide')
  await page.getByRole('option', { name: /Show the guide/ }).first().click()
  await expect(guideText(page)).toHaveText(/Change a value in the YAML/)
})

for (const theme of ['dark', 'light'] as const) {
  test(`the guide passes axe in the ${theme} theme`, async ({ page }) => {
    await openApp(page, theme)
    await expect(guide(page)).toBeVisible()
    await analyzeAccessibility(page)
  })
}

test('at 375px the guide stays inside the page and its button is large enough to press', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 })
  await openApp(page)
  await expect(guide(page)).toBeVisible()
  const box = await guide(page).boundingBox()
  expect(box!.x).toBeGreaterThanOrEqual(0)
  expect(box!.x + box!.width).toBeLessThanOrEqual(375)
  const action = await page.getByRole('button', { name: 'Go to the YAML' }).boundingBox()
  expect(action!.height).toBeGreaterThanOrEqual(40)
  expect(action!.x + action!.width).toBeLessThanOrEqual(375)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(0)
})
