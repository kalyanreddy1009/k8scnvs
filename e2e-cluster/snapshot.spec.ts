// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { analyzeAccessibility, openApp } from '../e2e/helpers'

function desiredDeployment(image: string): string {
  return `apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: web\n  namespace: default\nspec:\n  selector:\n    matchLabels:\n      app: web\n  template:\n    metadata:\n      labels:\n        app: web\n    spec:\n      containers:\n        - name: app\n          image: ${image}\n`
}

async function importDesiredDeployment(page: Page, image: string) {
  await page.getByLabel('Choose a YAML manifest to import').setInputFiles({
    name: 'desired-deployment.yaml',
    mimeType: 'application/yaml',
    buffer: Buffer.from(desiredDeployment(image)),
  })
  await expect(page.locator('.react-flow__node')).toHaveCount(3)
}

async function readSnapshot(page: Page, theme: 'dark' | 'light', desiredImage?: string) {
  await openApp(page, theme)
  if (desiredImage) await importDesiredDeployment(page, desiredImage)
  await page.getByRole('button', { name: 'Cluster Explorer', exact: true }).click()
  await page.getByLabel('Choose kubeconfig file').setInputFiles(process.env.K8SCNVS_ENVTEST_KUBECONFIG!)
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
    // This page can be the first one opened, so its badges must not depend on styles another page loads.
    await expect(page.locator('.observed-node .status-badge').first()).toHaveCSS('border-top-style', 'solid')
    const legend = (await page.locator('.observed-graph-legend').boundingBox())!
    const graph = (await page.locator('.observed-graph-canvas .react-flow').boundingBox())!
    expect(graph.y).toBeGreaterThanOrEqual(legend.y + legend.height - 1)
    await analyzeAccessibility(page)

    await page.getByRole('button', { name: 'Disconnect', exact: true }).click()
    await expect(page.getByText('No observed snapshot', { exact: true })).toBeVisible()
    await expect(page.getByText('Disconnected. Observed state and the in-memory kubeconfig were cleared.')).toBeVisible()
    await expect(page.locator('.cluster-credential-state')).toHaveCount(0)
  })
}

for (const theme of ['dark', 'light'] as const) {
  test(`${theme}: real desired image mismatch is modified with a path and no values`, async ({ page }) => {
    await readSnapshot(page, theme, 'nginx:1.26')
    const row = page.locator('.drift-table-scroll tbody tr').filter({ hasText: 'apps/Deployment/default/web' })
    await expect(row).toHaveAttribute('data-drift-state', 'modified')
    await expect(row.locator('.drift-badge')).toHaveText('modified')
    await expect(row.locator('td').nth(2)).toContainText('spec.template.spec.containers[0].image')
    await expect(row).not.toContainText('nginx:1.26')
    await expect(row).not.toContainText('nginx:1.27')
    const node = page.locator('.observed-node').filter({ hasText: 'Deployment' })
    await expect(node).toHaveAttribute('data-drift-status', 'modified')
    await expect(node.locator('.status-badge')).toHaveText('modified')
    await analyzeAccessibility(page)
  })

  test(`${theme}: matching minimal desired Deployment is not modified by server-extra fields`, async ({ page }) => {
    await readSnapshot(page, theme, 'nginx:1.27')
    const row = page.locator('.drift-table-scroll tbody tr').filter({ hasText: 'apps/Deployment/default/web' })
    await expect(row).toHaveAttribute('data-drift-state', 'unknown')
    await expect(row.locator('.drift-badge')).toHaveText('unknown')
    await expect(row.locator('td').nth(2)).toHaveText('None')
    await expect(row.locator('td').nth(3)).not.toHaveText('None')
    await expect(row).toContainText('spec.progressDeadlineSeconds')
    await expect(page.locator('.drift-summary-line strong')).toContainText('0 modified')
    await expect(page.locator('.cluster-drift')).toContainText('Unknown observed-only fields are not confirmed drift.')
    await analyzeAccessibility(page)
  })
}

for (const theme of ['dark', 'light'] as const) {
  test(`${theme}: drift table uses comparison states and snapshot age refreshes`, async ({ page }) => {
    await openApp(page, theme)
    await page.getByLabel('Choose a YAML manifest to import').setInputFiles({
      name: 'desired-configmaps.yaml',
      mimeType: 'application/yaml',
      buffer: Buffer.from(`apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: observed-a\n  namespace: default\ndata:\n  visible: actual-observed-a\n---\napiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: desired-only\n  namespace: default\ndata:\n  visible: desired\n`),
    })
    await expect(page.locator('.react-flow__node')).toHaveCount(2)
    await page.clock.install()
    await page.getByRole('button', { name: 'Cluster Explorer', exact: true }).click()
    await page.getByLabel('Choose kubeconfig file').setInputFiles(process.env.K8SCNVS_ENVTEST_KUBECONFIG!)
    await expect(page.getByText('Loaded 1 context without storing the kubeconfig.')).toBeVisible()
    await page.getByRole('button', { name: 'Read cluster snapshot', exact: true }).click()
    await expect(page.getByText('Observed 12 resources from the selected API server.')).toBeVisible()

    const matchingRow = page.locator('.drift-table-scroll tbody tr').filter({ hasText: 'core/ConfigMap/default/observed-a' })
    const desiredOnlyRow = page.locator('.drift-table-scroll tbody tr').filter({ hasText: 'core/ConfigMap/default/desired-only' })
    const observedOnlyRow = page.locator('.drift-table-scroll tbody tr').filter({ hasText: 'core/ConfigMap/default/observed-b' })
    await expect.soft(matchingRow).toHaveAttribute('data-drift-state', 'matching')
    await expect.soft(matchingRow.locator('.drift-badge')).toHaveText('matching')
    await expect.soft(desiredOnlyRow).toHaveAttribute('data-drift-state', 'desired-only')
    await expect.soft(desiredOnlyRow.locator('.drift-badge')).toHaveText('desired-only')
    await expect.soft(observedOnlyRow).toHaveAttribute('data-drift-state', 'observed-only')
    await expect.soft(observedOnlyRow.locator('.drift-badge')).toHaveText('observed-only')

    await page.clock.runFor(61_000)
    await expect.soft(page.locator('.drift-snapshot-stale')).toBeVisible()
    await expect.soft(matchingRow).toHaveAttribute('data-drift-state', 'stale')
    await expect.soft(matchingRow.locator('.drift-badge')).toHaveText('stale')
    await expect.soft(observedOnlyRow).toHaveAttribute('data-drift-state', 'stale')
    await expect.soft(observedOnlyRow.locator('.drift-badge')).toHaveText('stale')
    await expect.soft(desiredOnlyRow).toHaveAttribute('data-drift-state', 'desired-only')
    await analyzeAccessibility(page)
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
