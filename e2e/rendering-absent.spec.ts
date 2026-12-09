// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { openApp } from './helpers'

test('helper absence is explicit and does not change the browser-only workspace', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await openApp(page)
  await expect(page.locator('.react-flow__node')).toHaveCount(6)

  await page.getByRole('button', { name: 'Helm Explorer', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Helm and Kustomize', exact: true })).toBeVisible()
  await expect(page.getByText('Local rendering helper is unavailable. Start k8scnvs with the helper enabled.', { exact: true })).toBeVisible()
  const helmTab = page.getByRole('tab', { name: 'Helm charts', exact: true })
  await helmTab.focus()
  await helmTab.press('ArrowRight')
  await expect(page.getByRole('tab', { name: 'Kustomize', exact: true })).toHaveAttribute('aria-selected', 'true')
  await page.getByRole('tab', { name: 'Kustomize', exact: true }).press('Home')
  await expect(helmTab).toHaveAttribute('aria-selected', 'true')

  await page.getByRole('button', { name: 'Architecture Studio', exact: true }).click()
  await expect(page.locator('.react-flow__node')).toHaveCount(6)
  await expect(page.getByText('storefront', { exact: true }).first()).toBeVisible()
  expect(errors).toEqual([])
})
