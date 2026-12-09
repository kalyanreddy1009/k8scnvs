// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { analyzeAccessibility, openApp } from './helpers'

for (const width of [375, 768, 1280]) {
  for (const theme of ['dark', 'light'] as const) {
    test(`${width}px ${theme}: applicable inspector tabs and axe`, async ({ page }) => {
      await page.setViewportSize({ width, height: width === 375 ? 740 : 900 })
      await openApp(page, theme)
      await page.locator('[data-id="/Service/boutique/storefront"]').click()
      await expect(page.getByRole('complementary', { name: 'Selection inspector' })).toBeVisible()
      await expect(page.getByRole('tab', { name: 'Events' })).toHaveCount(0)

      for (const tab of ['Overview', 'Configuration', 'Relationships', 'YAML', 'Explanation']) {
        await page.getByRole('tab', { name: tab, exact: true }).click()
        await expect(page.getByRole('tab', { name: tab, exact: true })).toHaveAttribute('aria-selected', 'true')
        await analyzeAccessibility(page)
      }
    })
  }
}
