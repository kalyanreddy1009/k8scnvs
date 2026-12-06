import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { analyzeAccessibility, openApp } from '../e2e/helpers'

async function readSnapshot(page: Page, theme: 'dark' | 'light') {
  await openApp(page, theme)
  await page.getByRole('button', { name: 'Cluster Explorer', exact: true }).click()
  await page.getByLabel('Choose kubeconfig file').setInputFiles(process.env.KUBECANVAS_ENVTEST_KUBECONFIG!)
  await expect(page.getByText('Loaded 1 context without storing the kubeconfig.')).toBeVisible()
  await page.getByRole('button', { name: 'Read cluster snapshot', exact: true }).click()
  await expect(page.getByText('Observed 12 resources from the selected API server.')).toBeVisible()
  await expect(page.locator('.observed-node')).toHaveCount(12)
  await expect(page.locator('.observed-edge')).toHaveCount(5)
}

for (const theme of ['dark', 'light'] as const) {
  test(`${theme}: real envtest snapshot has owners, EndpointSlices and safe disconnect`, async ({ page }) => {
    await readSnapshot(page, theme)
    await expect(page.getByText('web-abc-1', { exact: true }).first()).toBeVisible()
    await expect(page.getByText('v1.37.0', { exact: true })).toBeVisible()
    await page.locator('.cluster-resource-details summary').click()
    await expect(page.getByText('Pending', { exact: true }).first()).toBeVisible()
    await expect(page.locator('.cluster-workbench')).not.toContainText('ENVTEST-SECRET-CANARY-5bd1')
    await analyzeAccessibility(page)

    await page.getByRole('button', { name: 'Disconnect', exact: true }).click()
    await expect(page.getByText('No observed snapshot', { exact: true })).toBeVisible()
    await expect(page.getByText('Disconnected. Observed state and the in-memory kubeconfig were cleared.')).toBeVisible()
    await expect(page.locator('.cluster-credential-state')).toHaveCount(0)
  })
}

for (const width of [375, 768, 1280]) {
  for (const theme of ['dark', 'light'] as const) {
    test(`${width}px ${theme}: observed cluster snapshot is responsive and accessible`, async ({ page }) => {
      await page.setViewportSize({ width, height: width === 375 ? 740 : 900 })
      await readSnapshot(page, theme)
      await analyzeAccessibility(page)
      const overflow = await page.evaluate(() => ({ viewport: window.innerWidth, content: document.documentElement.scrollWidth }))
      expect(overflow.content).toBeLessThanOrEqual(overflow.viewport)
    })
  }
}
