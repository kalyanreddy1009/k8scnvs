// SPDX-License-Identifier: AGPL-3.0-only
import { spawnSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { parse } from 'yaml'
import { analyzeAccessibility, openApp } from '../e2e/helpers'
import { browserExcludesValues } from './credentialUtils'

interface TokenFixture {
  server: string
  certificateAuthorityData: string
  token: string
}

function names(theme: string) {
  return {
    serviceAccount: `k8scnvs-token-${theme}`,
    roleBinding: `k8scnvs-token-${theme}`,
    clusterRoleBinding: `k8scnvs-token-${theme}`,
  }
}

function adminKubectl(args: string[], input?: string): string {
  const assets = process.env.KUBEBUILDER_ASSETS ?? (process.env.LOCALAPPDATA
    ? join(process.env.LOCALAPPDATA, 'kubebuilder-envtest', 'k8s', '1.37.0-windows-amd64')
    : undefined)
  const adminKubeconfig = process.env.K8SCNVS_ENVTEST_ADMIN_KUBECONFIG
  if (!assets || !adminKubeconfig) throw new Error('The envtest admin kubectl environment is not available.')
  const executable = join(assets, process.platform === 'win32' ? 'kubectl.exe' : 'kubectl')
  const result = spawnSync(executable, args, {
    env: { ...process.env, KUBECONFIG: adminKubeconfig },
    input,
    encoding: 'utf8',
    timeout: 20_000,
    windowsHide: true,
  })
  if (result.error || result.status !== 0) {
    throw new Error(`Admin kubectl ${args[0] ?? 'operation'} failed for the credential E2E fixture.`)
  }
  return result.stdout
}

async function createTokenFixture(theme: string): Promise<TokenFixture> {
  const fixtureNames = names(theme)
  const subject = { kind: 'ServiceAccount', name: fixtureNames.serviceAccount, namespace: 'default' }
  adminKubectl(['apply', '-f', '-'], JSON.stringify({
    apiVersion: 'v1',
    kind: 'List',
    items: [
      { apiVersion: 'v1', kind: 'ServiceAccount', metadata: { name: fixtureNames.serviceAccount, namespace: 'default' } },
      {
        apiVersion: 'rbac.authorization.k8s.io/v1',
        kind: 'RoleBinding',
        metadata: { name: fixtureNames.roleBinding, namespace: 'default' },
        subjects: [subject],
        roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'Role', name: 'k8scnvs-reader' },
      },
      {
        apiVersion: 'rbac.authorization.k8s.io/v1',
        kind: 'ClusterRoleBinding',
        metadata: { name: fixtureNames.clusterRoleBinding },
        subjects: [subject],
        roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: 'k8scnvs-envtest-discovery' },
      },
    ],
  }))
  const token = adminKubectl([
    'create', 'token', fixtureNames.serviceAccount, '--namespace=default', '--duration=15m',
  ]).trim()
  if (!token) throw new Error('The envtest TokenRequest returned no token.')

  const adminKubeconfig = process.env.K8SCNVS_ENVTEST_ADMIN_KUBECONFIG!
  const config = parse(await readFile(adminKubeconfig, 'utf8')) as {
    clusters?: Array<{ cluster?: { server?: string; 'certificate-authority-data'?: string } }>
  }
  const cluster = config.clusters?.[0]?.cluster
  if (!cluster?.server || !cluster['certificate-authority-data']) {
    throw new Error('The envtest admin kubeconfig has no inline server CA.')
  }
  return {
    server: cluster.server,
    certificateAuthorityData: Buffer.from(cluster['certificate-authority-data'], 'base64').toString('utf8'),
    token,
  }
}

function cleanupTokenFixture(theme: string): void {
  const fixtureNames = names(theme)
  adminKubectl(['delete', 'rolebinding', fixtureNames.roleBinding, '--namespace=default', '--ignore-not-found=true', '--wait=true'])
  adminKubectl(['delete', 'clusterrolebinding', fixtureNames.clusterRoleBinding, '--ignore-not-found=true', '--wait=true'])
  adminKubectl(['delete', 'serviceaccount', fixtureNames.serviceAccount, '--namespace=default', '--ignore-not-found=true', '--wait=true'])
}

async function fillManualCredentials(page: Page, fixture: TokenFixture): Promise<void> {
  await page.locator('#manual-server').fill(fixture.server)
  await page.locator('#manual-ca').fill(fixture.certificateAuthorityData)
  await page.locator('#manual-token').fill(fixture.token)
}

for (const theme of ['dark', 'light'] as const) {
  test(`${theme}: manual short-lived ServiceAccount token reads real state without credential retention`, async ({ page }) => {
    let fixture: TokenFixture | undefined
    try {
      fixture = await createTokenFixture(theme)
      await openApp(page, theme)
      await page.getByRole('button', { name: 'Cluster Explorer', exact: true }).click()
      let contextRequests = 0
      await page.route('**/v1/cluster/contexts', async (route) => {
        contextRequests += 1
        await route.continue()
      })
      await page.getByRole('button', { name: 'Manual token', exact: true }).click()
      const tokenInput = page.getByLabel('ServiceAccount token', { exact: true })
      await expect(tokenInput).toHaveAttribute('type', 'password')

      await fillManualCredentials(page, { ...fixture, server: 'http://127.0.0.1:6443' })
      await page.getByRole('button', { name: 'Connect with token', exact: true }).click()
      await expect(page.locator('.cluster-error')).toContainText('HTTPS server URL')
      await fillManualCredentials(page, { ...fixture, certificateAuthorityData: 'not-a-certificate' })
      await page.getByRole('button', { name: 'Connect with token', exact: true }).click()
      await expect(page.locator('.cluster-error')).toContainText('CA certificate')
      await fillManualCredentials(page, { ...fixture, token: 'invalid token with whitespace' })
      await page.getByRole('button', { name: 'Connect with token', exact: true }).click()
      await expect(page.locator('.cluster-error')).toContainText('Token')
      expect(contextRequests).toBe(0)

      await fillManualCredentials(page, fixture)
      await page.getByRole('button', { name: 'Connect with token', exact: true }).click()
      await expect.poll(() => tokenInput.evaluate((element) => (element as HTMLInputElement).value.length)).toBe(0)
      await expect(page.getByText('Loaded 1 context without storing the kubeconfig.')).toBeVisible()
      await expect(page.getByRole('combobox', { name: 'Context', exact: true })).toHaveValue('token')
      await expect(page.getByRole('textbox', { name: 'Namespace (optional)', exact: true })).toHaveValue('default')
      expect(contextRequests).toBe(1)
      await page.getByRole('button', { name: 'Read cluster snapshot', exact: true }).click()
      await expect(page.getByText('Observed 12 resources from the selected API server.')).toBeVisible()
      await expect(page.locator('.observed-node')).toHaveCount(12)
      await expect(page.locator('.observed-edge')).toHaveCount(5)
      await expect(page.locator('.cluster-workbench')).not.toContainText('ENVTEST-SECRET-CANARY-5bd1')
      await analyzeAccessibility(page)

      await page.getByRole('button', { name: 'Disconnect', exact: true }).click()
      await expect(page.getByText('Disconnected. Observed state and the in-memory kubeconfig were cleared.')).toBeVisible()
      await expect(page.getByText('No observed snapshot', { exact: true })).toBeVisible()
      await expect(page.getByLabel('API server URL', { exact: true })).toHaveValue('')
      await expect(page.getByLabel('CA certificate (PEM)', { exact: true })).toHaveValue('')
      await expect.poll(() => tokenInput.evaluate((element) => (element as HTMLInputElement).value.length)).toBe(0)
      await expect(page.getByLabel('Default namespace (optional)', { exact: true })).toHaveValue('')
      await expect(page.locator('.cluster-credential-state')).toHaveCount(0)
      const excludesCredentials = await browserExcludesValues(page, [
        fixture.token,
        fixture.certificateAuthorityData,
        Buffer.from(fixture.certificateAuthorityData, 'utf8').toString('base64'),
        'ENVTEST-SECRET-CANARY-5bd1',
      ])
      expect(excludesCredentials).toBe(true)

      await page.getByLabel('API server URL', { exact: true }).fill('https://mode-switch.invalid')
      await page.getByLabel('CA certificate (PEM)', { exact: true }).fill('mode-switch-ca-canary')
      await tokenInput.fill('mode-switch-token-canary')
      await page.getByLabel('Default namespace (optional)', { exact: true }).fill('default')
      await page.getByRole('button', { name: 'Kubeconfig file', exact: true }).click()
      await page.getByRole('button', { name: 'Manual token', exact: true }).click()
      await expect(page.getByLabel('API server URL', { exact: true })).toHaveValue('')
      await expect(page.getByLabel('CA certificate (PEM)', { exact: true })).toHaveValue('')
      await expect.poll(() => tokenInput.evaluate((element) => (element as HTMLInputElement).value.length)).toBe(0)
      await expect(page.getByLabel('Default namespace (optional)', { exact: true })).toHaveValue('')
    } finally {
      cleanupTokenFixture(theme)
    }
  })
}
