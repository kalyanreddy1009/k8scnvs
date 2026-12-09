// SPDX-License-Identifier: AGPL-3.0-only
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { analyzeAccessibility, openApp } from '../e2e/helpers'

function adminKubectl(args: string[]): void {
  const assets = process.env.KUBEBUILDER_ASSETS ?? (process.env.LOCALAPPDATA
    ? join(process.env.LOCALAPPDATA, 'kubebuilder-envtest', 'k8s', '1.37.0-windows-amd64')
    : undefined)
  const adminKubeconfig = process.env.K8SCNVS_ENVTEST_ADMIN_KUBECONFIG
  if (!assets || !adminKubeconfig) throw new Error('The envtest admin kubectl environment is not available.')
  const executable = join(assets, process.platform === 'win32' ? 'kubectl.exe' : 'kubectl')
  const result = spawnSync(executable, args, {
    env: { ...process.env, KUBECONFIG: adminKubeconfig },
    encoding: 'utf8',
    timeout: 15_000,
    windowsHide: true,
  })
  if (result.error || result.status !== 0) {
    throw new Error(`Admin kubectl ${args[0] ?? 'operation'} failed for the watch E2E fixture.`)
  }
}

async function importDesiredConfigMap(page: Page, name: string): Promise<void> {
  await page.getByLabel('Choose a YAML manifest to import').setInputFiles({
    name: 'desired-watch-configmap.yaml',
    mimeType: 'application/yaml',
    buffer: Buffer.from(`apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: ${name}\n  namespace: default\ndata:\n  phase: modified\n`),
  })
  await expect(page.locator('.react-flow__node')).toHaveCount(1)
}

for (const theme of ['dark', 'light'] as const) {
  test(`${theme}: real watch applies ConfigMap ADDED, MODIFIED and DELETED drift`, async ({ page }) => {
    const name = `watch-e2e-${theme}`
    try {
      await openApp(page, theme)
      await importDesiredConfigMap(page, name)
      await page.getByRole('button', { name: 'Cluster Explorer', exact: true }).click()
      await page.getByLabel('Choose kubeconfig file').setInputFiles(process.env.K8SCNVS_ENVTEST_KUBECONFIG!)
      await expect(page.getByText('Loaded 1 context without storing the kubeconfig.')).toBeVisible()
      await page.getByRole('button', { name: 'Read cluster snapshot', exact: true }).click()
      await expect(page.getByText('Observed 12 resources from the selected API server.')).toBeVisible()
      await expect(page.locator('.observed-node')).toHaveCount(12)

      const row = page.locator('.drift-table-scroll tbody tr').filter({ hasText: `core/ConfigMap/default/${name}` })
      const observedNode = page.locator(`.observed-node[aria-label="Observed ConfigMap default/${name}"]`)
      await expect(row).toHaveAttribute('data-drift-state', 'desired-only')
      await page.getByRole('button', { name: 'Start watch', exact: true }).click()
      await expect(page.locator('[data-watch-status]')).toHaveAttribute('data-watch-status', /starting|running/)
      await expect(page.getByRole('combobox', { name: 'Context', exact: true })).toBeDisabled()
      await expect(page.getByRole('textbox', { name: 'Namespace (optional)', exact: true })).toBeDisabled()

      adminKubectl(['create', 'configmap', name, '--namespace=default', '--from-literal=phase=added'])
      await expect(page.locator('.observed-node')).toHaveCount(13)
      await expect(observedNode).toBeVisible()
      await expect(observedNode).toHaveAttribute('data-drift-status', 'modified')
      await expect(row).toHaveAttribute('data-drift-state', 'modified')
      await expect(row.locator('td').nth(2)).toContainText('data.phase')
      await expect(page.locator('[data-watch-status]')).toHaveAttribute('data-watch-status', 'running')

      adminKubectl(['patch', 'configmap', name, '--namespace=default', '--type=merge', '--patch', JSON.stringify({ data: { phase: 'modified' } })])
      await expect(row).toHaveAttribute('data-drift-state', 'matching')
      await expect(row.locator('td').nth(2)).toHaveText('None')
      await expect(observedNode).toHaveAttribute('data-drift-status', 'unchanged')
      await expect(page.locator('.observed-node')).toHaveCount(13)

      adminKubectl(['delete', 'configmap', name, '--namespace=default', '--wait=true'])
      await expect(page.locator('.observed-node')).toHaveCount(12)
      await expect(observedNode).toHaveCount(0)
      await expect(row).toHaveAttribute('data-drift-state', 'desired-only')

      await page.getByRole('button', { name: 'Stop watch', exact: true }).click()
      await expect(page.locator('[data-watch-status]')).toHaveAttribute('data-watch-status', 'stopped')
      await expect(page.getByText('Watch stopped. Last observed state is retained.', { exact: true })).toBeVisible()
      await expect(page.locator('.cluster-workbench')).not.toContainText('ENVTEST-SECRET-CANARY-5bd1')
      await analyzeAccessibility(page)

      await page.getByRole('button', { name: 'Disconnect', exact: true }).click()
      await expect(page.getByText('No observed snapshot', { exact: true })).toBeVisible()
      await expect(page.locator('.cluster-credential-state')).toHaveCount(0)
    } finally {
      adminKubectl(['delete', 'configmap', name, '--namespace=default', '--ignore-not-found=true', '--wait=true'])
    }
  })
}
