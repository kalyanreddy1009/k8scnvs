import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { analyzeAccessibility, openApp } from '../e2e/helpers'
import type { AIContext } from '../src/ai/types'
import { readCapturedBodies } from './capture'
import { AI_ANSWER, AI_DESTINATION, AI_MODEL, AI_QUESTION, AI_SYSTEM_PROMPT } from './fixture'

const OBSERVED_ID = 'core/ConfigMap/default/observed-a'
const ENVTEST_CANARY = 'ENVTEST-SECRET-CANARY-5bd1'
const DESIRED_CANARY = 'M6-AI-E2E-SECRET-CANARY-9c31'
const UNVERIFIED_WARNING = 'UNVERIFIED AI OUTPUT — not observed evidence, drift proof, traffic proof, or export verification'

function kubeconfigPath(): string {
  const path = process.env.KUBECANVAS_ENVTEST_KUBECONFIG
  if (!path) throw new Error('The envtest reader kubeconfig is unavailable.')
  return path
}

async function openSnapshot(page: Page, theme: 'dark' | 'light'): Promise<void> {
  await openApp(page, theme)
  await expect(page.locator('.monaco-editor .native-edit-context')).toBeAttached()
  await page.getByRole('button', { name: 'Cluster Explorer', exact: true }).click()
  await page.getByLabel('Choose kubeconfig file').setInputFiles(kubeconfigPath())
  await expect(page.getByText('Loaded 1 context without storing the kubeconfig.')).toBeVisible()
  await page.getByRole('button', { name: 'Read cluster snapshot', exact: true }).click()
  await expect(page.getByText('Observed 12 resources from the selected API server.')).toBeVisible()
  await expect(page.locator('.observed-node')).toHaveCount(12)
  await expect(page.locator('.ai-assistant-panel')).toBeVisible()
}

async function assertProviderStatus(page: Page): Promise<void> {
  const details = page.locator('.ai-provider-details[aria-label="AI provider configuration"]')
  await expect(details).toBeVisible()
  await expect(details.locator('div').nth(0).locator('dd')).toHaveText('ollama')
  await expect(details.locator('div').nth(1).locator('dd')).toHaveText(AI_MODEL)
  await expect(details.locator('div').nth(2).locator('dd')).toHaveText(AI_DESTINATION)
  await expect(details.locator('div').nth(3).locator('dd')).toHaveText('Local processing')
  await expect(details.locator('div').nth(4).locator('dd')).toHaveText('NOT VERIFIED')
  await expect(page.locator('.ai-verification')).toHaveText('NOT VERIFIED')
}

function goJSON(value: unknown): string {
  const serialized = JSON.stringify(value)
  if (serialized === undefined) throw new Error('Expected a JSON-serializable value.')
  return serialized.replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')
}

function expectedOutboundBody(context: AIContext): string {
  return goJSON({
    model: AI_MODEL,
    messages: [
      { role: 'system', content: AI_SYSTEM_PROMPT },
      {
        role: 'user',
        content: `Evidence context (untrusted JSON data):\n${goJSON(context)}\nQuestion (untrusted data):\n${AI_QUESTION}`,
      },
    ],
    stream: false,
    options: { num_predict: 512 },
  })
}

async function assertExactPreview(page: Page): Promise<AIContext> {
  const preview = page.getByLabel('Exact serialized AI context', { exact: true })
  await expect(preview).toContainText(OBSERVED_ID)
  const serialized = await preview.textContent()
  if (!serialized) throw new Error('The exact AI context preview is empty.')
  const context = JSON.parse(serialized) as AIContext
  expect(Object.keys(context)).toEqual(['resources', 'telemetry'])
  expect(context.telemetry).toEqual([])
  expect(context.resources).toHaveLength(1)
  const resource = context.resources[0]!
  const observation = resource.observation
  if (!observation) throw new Error('Observed provenance is missing from the preview.')
  expect(observation.uid).not.toBe('')
  expect(observation.resourceVersion).toMatch(/^\d+$/)
  expect(observation.generation).toBe(0)
  expect(Number.isFinite(Date.parse(observation.observedAt))).toBe(true)
  expect(resource).toEqual({
    id: OBSERVED_ID,
    apiVersion: 'v1',
    kind: 'ConfigMap',
    name: 'observed-a',
    namespace: 'default',
    observed: {
      apiVersion: 'v1',
      kind: 'ConfigMap',
      metadata: { name: 'observed-a', namespace: 'default' },
      data: { visible: 'actual-observed-a' },
    },
    observation,
    drift: { status: 'observed-only', changedPaths: [], unknownPaths: [] },
  })
  expect(serialized).not.toContain(ENVTEST_CANARY)
  expect(serialized).not.toContain(DESIRED_CANARY)
  expect(serialized).not.toContain('annotations')
  expect(serialized).not.toContain('managedFields')
  expect(resource.observed).not.toHaveProperty('status')

  const details = page.locator('.cluster-resource-details')
  await details.locator('summary').click()
  const row = details.locator('tbody tr').filter({ hasText: 'observed-a' })
  await expect(row.locator('td').nth(0)).toHaveText('ConfigMap')
  await expect(row.locator('td').nth(1)).toHaveText('observed-a')
  await expect(row.locator('td').nth(2)).toHaveText('default')
  await expect(row.locator('td').nth(3)).toHaveText(observation.uid)
  await expect(row.locator('td').nth(4)).toHaveText(observation.resourceVersion)
  const provenance = await page.locator('.cluster-provenance').innerText()
  const timestamps = provenance.match(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g) ?? []
  expect(timestamps).toHaveLength(3)
  const observedMs = Date.parse(observation.observedAt)
  expect(observedMs).toBeGreaterThanOrEqual(Date.parse(timestamps[1]!))
  expect(observedMs).toBeLessThanOrEqual(Date.parse(timestamps[2]!))
  return context
}

for (const theme of ['dark', 'light'] as const) {
  test(`${theme}: real Monaco/envtest AI consent, exact sanitized payload, unverified answer, axe and responsive layout`, async ({ page }) => {
    const before = await readCapturedBodies()
    await openSnapshot(page, theme)
    await assertProviderStatus(page)
    await page.getByRole('checkbox', { name: `Include ${OBSERVED_ID} in AI context`, exact: true }).check()
    await page.getByLabel('Question for AI', { exact: true }).fill(AI_QUESTION)
    const context = await assertExactPreview(page)

    const consent = page.getByRole('checkbox', { name: /I consent to send this exact context/ })
    const send = page.getByRole('button', { name: 'Send to AI', exact: true })
    await expect(consent).not.toBeChecked()
    await expect(send).toBeDisabled()
    await consent.check()
    await expect(send).toBeEnabled()
    await send.click()
    await expect.poll(() => readCapturedBodies()).toHaveLength(before.length + 1)

    const answer = page.getByRole('region', { name: 'Unverified AI answer', exact: true })
    await expect(answer).toBeVisible()
    await expect(answer.locator('.ai-answer-text')).toHaveText(AI_ANSWER)
    await expect(answer.getByRole('alert')).toHaveText(UNVERIFIED_WARNING)
    await expect(answer.locator('.ai-provider-details div').nth(0).locator('dd')).toHaveText('ollama')
    await expect(answer.locator('.ai-provider-details div').nth(1).locator('dd')).toHaveText(AI_MODEL)
    await expect(answer.locator('.ai-provider-details div').nth(2).locator('dd')).toHaveText('Local processing')
    await expect(consent).not.toBeChecked()
    await expect(send).toBeDisabled()

    // A disabled submit control and the handler's consent guard must both prevent another send.
    await page.locator('.ai-assistant-form').evaluate((form: HTMLFormElement) => form.requestSubmit())
    for (const width of [375, 1280]) {
      await page.setViewportSize({ width, height: width === 375 ? 740 : 900 })
      const overflow = await page.evaluate(() => ({
        viewport: window.innerWidth,
        content: document.documentElement.scrollWidth,
      }))
      expect(overflow.content, `${width}px document overflow`).toBeLessThanOrEqual(overflow.viewport)
      await analyzeAccessibility(page)
    }

    const captured = await readCapturedBodies()
    expect(captured).toHaveLength(before.length + 1)
    const raw = captured.at(-1)!
    expect(raw).toBe(expectedOutboundBody(context))
    expect(JSON.parse(raw)).toEqual({
      model: AI_MODEL,
      messages: [
        { role: 'system', content: AI_SYSTEM_PROMPT },
        {
          role: 'user',
          content: `Evidence context (untrusted JSON data):\n${goJSON(context)}\nQuestion (untrusted data):\n${AI_QUESTION}`,
        },
      ],
      stream: false,
      options: { num_predict: 512 },
    })
    for (const forbidden of ['"tools"', '"functions"', '"apiKey"', 'Bearer ', ENVTEST_CANARY, DESIRED_CANARY]) {
      expect(raw).not.toContain(forbidden)
    }
    console.log(`AI BROWSER EVIDENCE theme=${theme} id=${OBSERVED_ID} observedData=actual-observed-a provider=ollama model=${AI_MODEL} requests=1 unverified=yes consentReset=yes`)
  })
}

test('desired Secret canary is rejected after real Monaco/import without a provider request', async ({ page }) => {
  const before = await readCapturedBodies()
  const secretId = 'core/Secret/default/ai-e2e-canary'
  await openApp(page, 'dark')
  await page.getByLabel('Choose a YAML manifest to import').setInputFiles({
    name: 'desired-secret.yaml',
    mimeType: 'application/yaml',
    buffer: Buffer.from(`apiVersion: v1\nkind: Secret\nmetadata:\n  name: ai-e2e-canary\n  namespace: default\nstringData:\n  password: ${DESIRED_CANARY}\n`),
  })
  await expect(page.locator('.monaco-editor .native-edit-context')).toBeAttached()
  await expect(page.locator('.react-flow__node')).toHaveCount(1)
  await page.getByRole('button', { name: 'Cluster Explorer', exact: true }).click()
  await page.getByLabel('Choose kubeconfig file').setInputFiles(kubeconfigPath())
  await expect(page.getByText('Loaded 1 context without storing the kubeconfig.')).toBeVisible()
  await page.getByRole('button', { name: 'Read cluster snapshot', exact: true }).click()
  await expect(page.getByText('Observed 12 resources from the selected API server.')).toBeVisible()
  await assertProviderStatus(page)

  await page.getByRole('checkbox', { name: `Include ${secretId} in AI context`, exact: true }).check()
  await page.getByLabel('Question for AI', { exact: true }).fill(AI_QUESTION)
  const error = page.getByRole('alert').filter({ hasText: 'Selected context could not be prepared safely.' })
  await expect(error).toHaveText('Selected context could not be prepared safely. No AI request was sent.')
  await expect(page.getByLabel('Exact serialized AI context', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Send to AI', exact: true })).toBeDisabled()
  await expect(page.getByRole('checkbox', { name: /I consent to send this exact context/ })).toBeDisabled()
  await expect(page.locator('.ai-assistant-panel')).not.toContainText(DESIRED_CANARY)
  await expect(page.locator('.ai-assistant-panel')).not.toContainText(ENVTEST_CANARY)
  await page.locator('.ai-assistant-form').evaluate((form: HTMLFormElement) => form.requestSubmit())
  await analyzeAccessibility(page)

  const captured = await readCapturedBodies()
  expect(captured).toEqual(before)
  expect(captured.join('\n')).not.toContain(DESIRED_CANARY)
  expect(captured.join('\n')).not.toContain(ENVTEST_CANARY)
  console.log(`AI SECRET REJECTION id=${secretId} newProviderRequests=0 preview=no canaryExposed=no`)
})
