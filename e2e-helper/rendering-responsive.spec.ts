// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { analyzeAccessibility, openApp } from '../e2e/helpers'

for (const width of [375, 768, 1280]) {
  for (const theme of ['dark', 'light'] as const) {
    test(`${width}px ${theme}: Helm Explorer rendering is responsive and accessible`, async ({ page }) => {
      test.setTimeout(120000)
      await page.setViewportSize({ width, height: width === 375 ? 740 : 900 })
      await openApp(page, theme)
      await page.getByRole('button', { name: 'Helm Explorer', exact: true }).click()
      await page.getByLabel('Choose Helm chart folder').setInputFiles('testdata/render/helm/storefront')
      await page.getByRole('button', { name: 'Render chart', exact: true }).click()
      await expect(page.locator('.render-results')).toContainText('Rendered 4 resources')
      await analyzeAccessibility(page)
      const overflow = await page.evaluate(() => ({ viewport: window.innerWidth, content: document.documentElement.scrollWidth }))
      expect(overflow.content).toBeLessThanOrEqual(overflow.viewport)
    })
  }
}
