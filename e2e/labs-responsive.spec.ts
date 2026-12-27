// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { analyzeAccessibility, openApp } from './helpers'

for (const width of [375, 768, 1280]) {
  for (const theme of ['dark', 'light'] as const) {
    test(`${width}px ${theme}: learning and simulation labs are responsive and accessible`, async ({ page }) => {
      test.setTimeout(90000)
      await page.setViewportSize({ width, height: width === 375 ? 740 : 900 })
      await openApp(page, theme)
      await page.getByRole('button', { name: 'Learning Lab', exact: true }).click()
      await expect(page.locator('.curriculum button')).toHaveCount(27)
      await page.getByRole('button', { name: /Multi-cluster concepts/ }).click()
      await page.getByRole('button', { name: 'Start lesson', exact: true }).click()
      await expect(page.getByLabel('Simulated cluster context')).toBeVisible()
      await expect(page.getByLabel('Simulated cluster context').locator('option')).toHaveCount(2)
      await page.getByRole('tab', { name: 'Live diagram', exact: true }).click()
      await expect(page.locator('.react-flow__node')).toHaveCount(5)
      await analyzeAccessibility(page)

      await page.getByRole('button', { name: 'Simulation Lab', exact: true }).click()
      await page.getByRole('radio', { name: 'Configuration errors', exact: true }).check()
      await expect(page.locator('.simulation-badge')).toHaveText('Simulated')
      await analyzeAccessibility(page)
      const overflow = await page.evaluate(() => ({ viewport: window.innerWidth, content: document.documentElement.scrollWidth }))
      expect(overflow.content).toBeLessThanOrEqual(overflow.viewport)
    })
  }
}
