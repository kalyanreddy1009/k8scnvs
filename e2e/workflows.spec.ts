// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { importManifest, openApp, replaceInEditor } from './helpers'

for (const theme of ['dark', 'light'] as const) {
  test.describe(`${theme} workflows`, () => {
    test.beforeEach(async ({ page }) => {
      await openApp(page, theme)
    })

    test('edits replicas through Monaco', async ({ page }) => {
      await replaceInEditor(page, 'replicas: 3', 'replicas: 5')
      await expect(page.locator('.resource-counts')).toContainText('6 expected')
      await expect(page.locator('.resource-counts')).toContainText('11 relationships')
      await expect(page.locator('.workspace .resource-row-name').filter({ hasText: 'storefront · expected Pod 5' })).toBeVisible()
      await expect(page.locator('.react-flow__node')).toHaveCount(8)
    })

    test('breaks and repairs a Service selector', async ({ page }) => {
      await importManifest(page, 'testdata/selector-mismatch.yaml')
      await expect(page.locator('.diagnostics-summary')).toContainText('1 warnings')
      await expect(page.locator('.resource-edge.selector')).toHaveCount(0)

      await replaceInEditor(page, 'app: missing', 'app: storefront')
      await expect(page.locator('.diagnostics-summary')).toContainText('0 warnings')
      await expect(page.locator('.resource-edge.selector')).toHaveCount(3)
    })

    test('retains invalid YAML and recovers', async ({ page }) => {
      await replaceInEditor(page, 'replicas: 3', 'replicas: [')
      await expect(page.getByText('Showing last valid configuration')).toBeVisible()
      await expect(page.locator('.react-flow__node')).toHaveCount(6)
      await expect(page.locator('.resource-counts')).toContainText('7 relationships')

      await replaceInEditor(page, 'replicas: [', 'replicas: 4')
      await expect(page.getByText('Showing last valid configuration')).toHaveCount(0)
      await expect(page.locator('.resource-counts')).toContainText('5 expected')
      await expect(page.locator('.resource-counts')).toContainText('9 relationships')
    })

    test('never shows the previous project after a bad import', async ({ page }) => {
      await importManifest(page, 'testdata/import-invalid.yaml')
      await expect(page.locator('.react-flow__node')).toHaveCount(0)
      await expect(page.getByText('No valid configuration yet')).toBeVisible()
      await expect(page.locator('.resource-row-name')).toHaveCount(0)
    })

    test('supports keyboard inspection, tabs, edges, and Escape', async ({ page }) => {
      const firstNode = page.locator('.react-flow__node').first()
      await firstNode.focus()
      await firstNode.press('Enter')
      await expect(page.getByRole('complementary', { name: 'Selection inspector' })).toBeVisible()

      const overview = page.getByRole('tab', { name: 'Overview' })
      const configuration = page.getByRole('tab', { name: 'Configuration' })
      const relationships = page.getByRole('tab', { name: 'Relationships' })
      const yaml = page.getByRole('tab', { name: 'YAML', exact: true })
      const explanation = page.getByRole('tab', { name: 'Explanation' })
      await overview.focus()
      await overview.press('ArrowRight')
      await expect(configuration).toBeFocused()
      await configuration.press('ArrowRight')
      await expect(relationships).toBeFocused()
      await relationships.press('ArrowRight')
      await expect(yaml).toBeFocused()
      await yaml.press('End')
      await expect(explanation).toBeFocused()
      await explanation.press('Home')
      await expect(overview).toBeFocused()

      const firstEdge = page.locator('.react-flow__edge').first()
      await firstEdge.focus()
      await firstEdge.press('Enter')
      await expect(page.getByText('Why this relationship exists')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('complementary', { name: 'Selection inspector' })).toHaveCount(0)
      await expect(firstEdge).toBeFocused()
    })
  })
}
