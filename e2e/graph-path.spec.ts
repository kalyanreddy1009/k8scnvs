// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { openApp } from './helpers'

const serviceCard = (page: import('@playwright/test').Page) =>
  page.locator('.react-flow__node').filter({ hasText: 'Service' })

test('a chosen card lights its path, steps the rest back, and names the path', async ({ page }) => {
  await openApp(page)
  await serviceCard(page).click()

  await expect(page.locator('.graph-canvas.has-path')).toHaveCount(1)
  await expect(page.locator('.react-flow__node.on-path')).toHaveCount(4)
  await expect(page.locator('.react-flow__node.on-path').first()).toHaveCSS('opacity', '1')
  await expect(page.locator('.react-flow__node').filter({ hasText: 'Deployment' })).toHaveCSS('opacity', '0.34')

  const caption = page.locator('.path-caption[role="status"]')
  await expect(caption).toContainText('Service')
  await expect(caption).toContainText('3 Pods')
  await expect(page.getByText('inferred relationship')).toHaveCount(0)

  const overlaps = await page.evaluate(() => {
    const box = document.querySelector('.path-caption')!.getBoundingClientRect()
    return [...document.querySelectorAll('.react-flow__node')].filter((node) => {
      const rect = node.getBoundingClientRect()
      return box.left < rect.right && box.right > rect.left && box.top < rect.bottom && box.bottom > rect.top
    }).length
  })
  expect(overlaps).toBe(0)

  await page.locator('.react-flow__pane').click({ position: { x: 4, y: 4 } })
  await expect(page.locator('.react-flow__node.on-path')).toHaveCount(0)
  await expect(page.locator('.graph-canvas.has-path')).toHaveCount(0)
  await expect(caption).toBeEmpty()
  await expect(page.getByText('inferred relationship')).toBeVisible()
})

test('Enter on a focused card does what a click does', async ({ page }) => {
  await openApp(page)
  await serviceCard(page).focus()
  await page.keyboard.press('Enter')

  await expect(page.locator('.react-flow__node.on-path')).toHaveCount(4)
  await expect(page.locator('.path-caption[role="status"]')).toContainText('3 Pods')
})

test.describe('with reduced motion', () => {
  test.use({ reducedMotion: 'reduce' })

  test('keeps the highlight and shows no moving light', async ({ page }) => {
    await openApp(page)
    await serviceCard(page).click()

    await expect(page.locator('.react-flow__node.on-path')).toHaveCount(4)
    await expect(page.locator('.edge-flow')).toHaveCount(3)
    await expect(page.locator('.edge-flow').first()).toBeHidden()
  })
})
