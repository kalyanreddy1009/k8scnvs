// SPDX-License-Identifier: AGPL-3.0-only
import { execFile } from 'node:child_process'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import { expect, test } from '@playwright/test'
import type { Page, Route } from '@playwright/test'
import { analyzeAccessibility, openApp } from '../e2e/helpers'
import { browserExcludesValues } from './credentialUtils'

const PROVIDER_TOKEN_CANARY = 'provider-token-canary-never-send-4c91'
const KUBECONFIG_CANARY = 'kubeconfig-credential-canary-never-retain-82bd'

const plan = {
  provider: 'gke',
  context: 'gke-context',
  server: 'https://gke.example',
  resolvedCommand: 'C:\\Program Files\\Google\\Cloud SDK\\google-cloud-sdk\\bin\\gke-gcloud-auth-plugin.exe',
  args: ['--use_application_default_credentials'],
} as const

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
}

async function runFakePlugin(): Promise<void> {
  try {
    const { stdout } = await promisify(execFile)(process.execPath, [resolve('e2e-cluster/fakeCloudPlugin.mjs')], {
      env: { FAKE_PROVIDER_TOKEN: PROVIDER_TOKEN_CANARY },
      timeout: 2000,
      maxBuffer: 64 * 1024,
      windowsHide: true,
    })
    const credential = JSON.parse(stdout) as { status?: { token?: string } }
    if (credential.status?.token !== PROVIDER_TOKEN_CANARY) throw new Error('Fake plugin returned the wrong credential.')
  } catch {
    throw new Error('The local fake credential plugin failed safely.')
  }
}

async function mockCloudHelper(page: Page) {
  const snapshots: Array<Record<string, unknown>> = []
  const watches: Array<Record<string, unknown>> = []
  await page.route('**/v1/cluster/contexts', (route) => json(route, {
    status: 'failed',
    error: { code: 'INVALID_KUBECONFIG', message: 'exec is disabled by default', retryable: false },
  }, 400))
  await page.route('**/v1/cluster/exec/prepare', (route) => json(route, {
    contexts: [{ name: 'gke-context', cluster: 'gke', namespace: 'default' }],
    plans: [plan],
  }))
  await page.route('**/v1/cluster/snapshot', async (route) => {
    await runFakePlugin()
    const envelope = route.request().postDataJSON() as Record<string, unknown>
    snapshots.push(envelope)
    await json(route, {
      jobId: envelope.jobId,
      status: 'complete',
      resources: [],
      warnings: [],
      provenance: {
        context: 'gke-context',
        serverVersion: 'v1.37.0-fixture',
        observedAt: '2026-12-08T12:00:00Z',
        collectionStartedAt: '2026-12-08T11:59:59Z',
        collectionCompletedAt: '2026-12-08T12:00:00Z',
        resourceVersions: { 'v1/configmaps': '1' },
      },
    })
  })
  await page.route('**/v1/cluster/watch', async (route) => {
    await runFakePlugin()
    watches.push(route.request().postDataJSON() as Record<string, unknown>)
    await route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: '' })
  })
  return { snapshots, watches }
}

for (const theme of ['dark', 'light'] as const) {
  test(`${theme}: exact GKE command confirmation never exposes provider or kubeconfig credentials`, async ({ page }) => {
    const consoleLines: string[] = []
    page.on('console', (message) => consoleLines.push(message.text()))
    const { snapshots, watches } = await mockCloudHelper(page)
    await openApp(page, theme)
    await page.getByRole('button', { name: 'Cluster Explorer', exact: true }).click()
    await page.getByLabel('Choose kubeconfig file').setInputFiles({
      name: 'cloud.yaml',
      mimeType: 'application/yaml',
      buffer: Buffer.from(KUBECONFIG_CANARY),
    })
    await expect(page.getByText(/Cloud commands require confirmation; real GKE\/EKS are NOT VERIFIED/)).toBeVisible()

    await page.getByRole('button', { name: 'Read cluster snapshot', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Confirm cloud credential plugin' })
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText(plan.resolvedCommand)
    await expect(dialog).toContainText(plan.server)
    await expect(dialog).toContainText(plan.args[0])
    await expect(dialog).toContainText('NOT VERIFIED')
    await analyzeAccessibility(page)
    await page.getByRole('button', { name: 'Cancel cloud exec', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(snapshots).toHaveLength(0)
    expect(watches).toHaveLength(0)

    await page.getByRole('button', { name: 'Read cluster snapshot', exact: true }).click()
    await page.getByRole('button', { name: 'Confirm and read snapshot', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Start watch', exact: true })).toBeVisible()
    expect(snapshots).toHaveLength(1)
    expect(snapshots[0]).toMatchObject({
      operation: 'cluster.snapshot',
      context: 'gke-context',
      kubeconfig: KUBECONFIG_CANARY,
      cloudExecConfirmation: plan,
    })
    expect(JSON.stringify(snapshots[0])).not.toContain(PROVIDER_TOKEN_CANARY)

    await page.getByRole('button', { name: 'Start watch', exact: true }).click()
    await expect.poll(() => watches.length).toBe(1)
    expect(watches[0]).toMatchObject({ operation: 'cluster.watch', context: 'gke-context', cloudExecConfirmation: plan })
    expect(JSON.stringify(watches[0])).not.toContain(PROVIDER_TOKEN_CANARY)
    expect(await browserExcludesValues(page, [PROVIDER_TOKEN_CANARY, KUBECONFIG_CANARY])).toBe(true)
    expect(consoleLines.join('\n')).not.toContain(PROVIDER_TOKEN_CANARY)
    expect(consoleLines.join('\n')).not.toContain(KUBECONFIG_CANARY)
    expect(test.info().project.use.trace).toBe('off')
    await analyzeAccessibility(page)
  })
}
