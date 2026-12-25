// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { analyzeAccessibility, openApp, replaceOccurrenceInEditor } from '../e2e/helpers'

async function openExplorer(page: Page, theme: 'dark' | 'light') {
  await openApp(page, theme)
  await page.getByRole('button', { name: 'Helm Explorer', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Helm and Kustomize', exact: true })).toBeVisible()
  await expect(page.getByText('Local rendering helper is unavailable. Start k8scnvs with the helper enabled.', { exact: true })).toHaveCount(0)
}

async function compareAndCheck(page: Page, from: string, to: string) {
  await page.getByLabel('Compare from').selectOption({ label: from })
  await page.getByLabel('Compare to').selectOption({ label: to })
  await page.getByRole('button', { name: 'Compare renders', exact: true }).click()
  await expect(page.locator('.render-diff')).toBeVisible()
  await expect(page.locator('.render-diff')).toContainText('scaled from 4 to 2')
  await expect(page.locator('.render-diff')).toContainText('spec.template.spec.containers[0].image')
  await expect(page.locator('.render-diff-node.modified').first()).toBeVisible()
  await expect(page.locator('.render-diff')).not.toContainText('secret-canary-never-display')
}

for (const theme of ['dark', 'light'] as const) {
  test(`${theme}: Helm values render, compare and open a real architecture through Monaco`, async ({ page }) => {
    test.setTimeout(120000)
    await openExplorer(page, theme)
    await page.getByLabel('Choose Helm chart folder').setInputFiles('testdata/render/helm/storefront')
    await expect(page.getByLabel('Release name')).toHaveValue('storefront')
    await page.getByLabel('Namespace', { exact: true }).fill('boutique')
    await page.getByLabel('Kubernetes version').fill('1.34.0')
    await page.getByLabel('API versions').fill('apps/v1')

    await page.getByRole('checkbox', { name: /values-production\.yaml/ }).check()
    await page.getByLabel('Configuration name').fill('production')
    await page.getByLabel('Values file to edit').selectOption('storefront/values-production.yaml')
    await expect(page.locator('.monaco-editor .native-edit-context')).toBeAttached()
    await page.getByRole('button', { name: 'Render chart', exact: true }).click()
    await expect(page.locator('.render-results')).toContainText('Rendered 4 resources')
    await expect(page.locator('.render-results')).toContainText(/not downloaded/i)
    await expect(page.locator('.render-results')).not.toContainText('helm-secret-canary-never-display')

    await page.getByRole('checkbox', { name: /values-production\.yaml/ }).uncheck()
    await page.getByRole('checkbox', { name: /values-staging\.yaml/ }).check()
    await page.getByLabel('Configuration name').fill('staging')
    await page.getByLabel('Values file to edit').selectOption('storefront/values-staging.yaml')
    await replaceOccurrenceInEditor(page, 'replicaCount: 1', 'replicaCount: 2')
    await page.getByRole('button', { name: 'Render chart', exact: true }).click()
    await expect(page.locator('.render-results')).toContainText('Rendered 4 resources')
    await compareAndCheck(page, 'production', 'staging')
    await analyzeAccessibility(page)

    await page.getByRole('button', { name: 'Open rendered architecture', exact: true }).click()
    await expect(page.locator('.workbench .react-flow__node')).toHaveCount(7)
    await expect(page.locator('.workbench .react-flow__node').filter({ hasText: 'storefront-storefront' }).first()).toBeVisible()
    await expect(page.locator('.workbench .monaco-editor')).not.toContainText('helm-secret-canary-never-display')
  })

  test(`${theme}: Kustomize overlays render, compare and open a real architecture through Monaco`, async ({ page }) => {
    test.setTimeout(120000)
    await openExplorer(page, theme)
    await page.getByRole('tab', { name: 'Kustomize', exact: true }).click()
    await page.getByLabel('Choose Kustomize folder').setInputFiles('testdata/render/kustomize')
    await page.getByLabel('Overlay').selectOption('kustomize/overlays/production')
    await page.getByLabel('Configuration name').fill('production')
    await page.getByRole('button', { name: 'Render overlay', exact: true }).click()
    await expect(page.locator('.render-results')).toContainText('Rendered 4 resources')
    await expect(page.locator('.render-results')).not.toContainText('kustomize-secret-canary-never-display')

    await page.getByLabel('Overlay').selectOption('kustomize/overlays/staging')
    await page.getByLabel('Configuration name').fill('staging')
    await page.getByLabel('Source file to edit').selectOption('kustomize/overlays/staging/replicas.yaml')
    await replaceOccurrenceInEditor(page, 'replicas: 1', 'replicas: 2')
    await page.getByRole('button', { name: 'Render overlay', exact: true }).click()
    await expect(page.locator('.render-results')).toContainText('Rendered 4 resources')
    await compareAndCheck(page, 'production', 'staging')
    await analyzeAccessibility(page)

    await page.getByRole('button', { name: 'Open rendered architecture', exact: true }).click()
    await expect(page.locator('.workbench .react-flow__node')).toHaveCount(7)
    await expect(page.locator('.workbench .react-flow__node').filter({ hasText: 'storefront' }).first()).toBeVisible()
    await expect(page.locator('.workbench .monaco-editor')).not.toContainText('kustomize-secret-canary-never-display')
  })
}
