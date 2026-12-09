// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { analyzeAccessibility, openApp } from './helpers'

test('About dialog opens from the rail, links to source, passes axe, and closes with Escape', async ({ page }) => {
  await openApp(page, 'dark')
  const trigger = page.getByRole('button', { name: 'About k8scnvs' })
  await trigger.click()

  const dialog = page.getByRole('dialog', { name: 'k8scnvs' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('link', { name: 'Source code' })).toHaveAttribute('href', 'https://github.com/kalyanreddy1009/k8scnvs')
  await analyzeAccessibility(page)

  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(trigger).toBeFocused()
})
