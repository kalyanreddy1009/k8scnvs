// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { analyzeAccessibility, openApp } from './helpers'

async function openGallery(page: Page) {
  await page.getByLabel('Import files').click()
  await page.getByRole('button', { name: 'Example projects', exact: true }).click()
  const gallery = page.getByRole('dialog', { name: 'Example projects' })
  await expect(gallery.locator('.graph-thumbnail svg')).toHaveCount(5)
  return gallery
}

for (const theme of ['dark', 'light'] as const) {
  test(`the example gallery previews every project and passes axe in the ${theme} theme`, async ({ page }) => {
    await openApp(page, theme)
    await openGallery(page)
    await analyzeAccessibility(page)
  })
}

test('an example opens as a project of its own and leaves the open project alone', async ({ page }) => {
  await openApp(page)
  await expect(page.locator('.persistence-status')).toHaveText('Saved locally')
  const gallery = await openGallery(page)
  await gallery.getByRole('button', { name: /^Find the bugs/ }).click()

  await expect(gallery).toBeHidden()
  await expect(page.locator('.project-name')).toHaveText('Find the bugs')
  await expect(page.locator('.react-flow__node').filter({ hasText: 'not found in this project' }).first()).toBeVisible()

  await page.getByRole('button', { name: /Manage saved projects/ }).click()
  const projects = page.getByRole('dialog', { name: 'Saved projects' })
  await expect(projects).toContainText('Boutique storefront')
  await expect(projects).toContainText('Find the bugs')
})
