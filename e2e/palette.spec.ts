// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { analyzeAccessibility, openApp } from './helpers'

for (const theme of ['dark', 'light'] as const) {
  test(`search opens from the keyboard and passes axe in the ${theme} theme`, async ({ page }) => {
    await openApp(page, theme)
    await page.keyboard.press('Control+k')
    await expect(page.locator('.palette-search input')).toBeFocused()
    await analyzeAccessibility(page)

    await page.keyboard.press('Escape')
    await expect(page.locator('.palette-search input')).toBeHidden()
  })
}

test('search finds a resource and opens its details', async ({ page }) => {
  await openApp(page)
  await page.getByRole('button', { name: /^Search (Ctrl\+|⌘)K$/ }).click()
  await page.locator('.palette-search input').fill('service storefront')
  await page.getByRole('option', { name: /storefront.*Service/ }).first().click()

  const inspector = page.getByRole('complementary', { name: 'Selection inspector' })
  await expect(inspector).toBeVisible()
  await expect(inspector).toContainText('Service')
})

test('search opens a page and a lesson with the keyboard alone', async ({ page }) => {
  await openApp(page)
  await page.keyboard.press('Control+k')
  await page.keyboard.type('simulation lab')
  await expect(page.getByRole('option', { name: 'Simulation Lab' }).first()).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Simulation Lab', level: 1 })).toBeVisible()

  await page.keyboard.press('Control+k')
  await page.keyboard.type('statefulsets')
  await page.keyboard.press('Enter')
  await expect(page.locator('#lesson-title')).toHaveText('StatefulSets')
})

test('what is typed while search is still loading stays out of the YAML editor', async ({ page }) => {
  await page.route('**/paletteCommands*', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500))
    await route.continue()
  })
  await openApp(page)
  const yaml = page.locator('.monaco-editor .view-lines')
  const before = await yaml.textContent()

  await page.keyboard.press('Control+k')
  await page.keyboard.type('statefulsets')
  await expect(page.getByRole('dialog', { name: 'Command palette' }).getByRole('status')).toHaveText('Loading…')
  await expect(page.locator('.palette-search input')).toHaveValue('statefulsets')
  await expect(page.getByRole('option', { name: /StatefulSets/ }).first()).toBeVisible()
  await page.keyboard.press('Escape')

  await expect(yaml).toHaveText(before!)
})
