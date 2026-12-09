// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { openApp } from './helpers'

test('cluster helper absence is explicit and preserves browser-only work', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await openApp(page)
  await expect(page.locator('.react-flow__node')).toHaveCount(6)

  await page.getByRole('button', { name: 'Cluster Explorer', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Cluster Explorer', exact: true })).toBeVisible()
  await expect(page.getByText('Cluster helper is unavailable. Start k8scnvs with the cluster helper enabled.', { exact: true })).toBeVisible()
  await expect(page.getByText('No observed snapshot', { exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'Architecture Studio', exact: true }).click()
  await expect(page.locator('.react-flow__node')).toHaveCount(6)
  expect(errors).toEqual([])
})
