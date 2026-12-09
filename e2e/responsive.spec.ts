// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { analyzeAccessibility, openApp } from './helpers'

for (const width of [375, 768, 1280]) {
  for (const theme of ['dark', 'light'] as const) {
    test(`${width}px ${theme}: responsive layout and axe`, async ({ page }, testInfo) => {
      await page.setViewportSize({
        width,
        height: width === 375 ? 740 : width === 768 ? 900 : 800,
      })
      await openApp(page, theme)

      await expect(page.locator('.graph-canvas')).toBeVisible()
      const overflow = await page.evaluate(() => ({
        viewport: window.innerWidth,
        content: document.documentElement.scrollWidth,
      }))
      expect(overflow.content).toBeLessThanOrEqual(overflow.viewport)

      if (width === 375) {
        const trigger = page.getByRole('button', { name: 'Open project explorer' })
        await trigger.click()
        await expect(page.getByRole('dialog', { name: 'Project and resource explorer' })).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog', { name: 'Project and resource explorer' })).toHaveCount(0)
        await expect(trigger).toBeFocused()
      }

      await analyzeAccessibility(page)
      await page.screenshot({ path: testInfo.outputPath(`${width}-${theme}.png`), fullPage: true })
    })
  }
}
