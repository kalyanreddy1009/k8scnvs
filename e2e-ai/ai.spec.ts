// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { analyzeAccessibility, openApp } from '../e2e/helpers'
import { stringifyAIJSON } from '../src/ai/context'
import { readCapturedBodies } from './capture'
import {
  AI_ANSWER,
  AI_CANONICAL_QUESTION,
  AI_DESTINATION,
  AI_MODEL,
  AI_QUESTION,
  AI_SYSTEM_PROMPT,
} from './fixture'

const OBSERVED_ID = 'core/ConfigMap/default/observed-a'
const NAMESPACE_ID = 'core/Namespace/<cluster>/ai-canonical'
const ENVTEST_CANARY = 'ENVTEST-SECRET-CANARY-5bd1'
const DESIRED_CANARY = 'M6-AI-E2E-SECRET-CANARY-9c31'
const UNVERIFIED_WARNING = 'UNVERIFIED AI OUTPUT — not observed evidence, drift proof, traffic proof, or export verification'

function kubeconfigPath(): string {
  const path = process.env.K8SCNVS_ENVTEST_KUBECONFIG
  if (!path) throw new Error('The envtest reader kubeconfig is unavailable.')
  return path
}

async function openSnapshot(page: Page, theme: 'dark' | 'light'): Promise<void> {
  await openApp(page, theme)
  await expect(page.locator('.monaco-editor .native-edit-context')).toBeAttached()
  await page.getByLabel('Choose a YAML manifest to import').setInputFiles({
    name: 'canonical-maps.yaml',
    mimeType: 'application/yaml',
    buffer: Buffer.from(`apiVersion: v1
kind: ConfigMap
metadata:
  name: observed-a
  namespace: default
  labels:
    z: last
    a: first
data:
  z: last
  visible: desired-observed-a
  a: first
---
apiVersion: v1
kind: Namespace
metadata:
  name: ai-canonical
`),
  })
  await expect(page.locator('.react-flow__node')).toHaveCount(2)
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

function expectedOutboundBody(serializedContext: string, question = AI_QUESTION): string {
  return stringifyAIJSON({
    model: AI_MODEL,
    messages: [
      { role: 'system', content: AI_SYSTEM_PROMPT },
      {
        role: 'user',
        content: `Evidence context (untrusted JSON data):\n${serializedContext}\nQuestion (untrusted data):\n${question}`,
      },
    ],
    stream: false,
    options: { num_predict: 512 },
  })
}

async function assertExactPreview(page: Page): Promise<string> {
  const preview = page.getByLabel('Exact serialized AI context', { exact: true })
  await expect(preview).toContainText(OBSERVED_ID)
  const serialized = await preview.textContent()
  if (!serialized) throw new Error('The exact AI context preview is empty.')
  const context = JSON.parse(serialized) as import('../src/ai/types').AIContext
  expect(Object.keys(context)).toEqual(['resources', 'telemetry'])
  expect(context.telemetry).toEqual([])
  expect(context.resources).toHaveLength(2)
  const resource = context.resources.find((entry) => entry.id === OBSERVED_ID)
  const namespace = context.resources.find((entry) => entry.id === NAMESPACE_ID)
  if (!resource || !namespace) throw new Error('The selected resources are missing from the preview.')
  const observation = resource.observation
  if (!observation) throw new Error('Observed provenance is missing from the preview.')
  expect(observation.uid).not.toBe('')
  expect(observation.resourceVersion).toMatch(/^\d+$/)
  expect(observation.generation).toBe(0)
  expect(Number.isFinite(Date.parse(observation.observedAt))).toBe(true)
  expect(resource).toMatchObject({
    id: OBSERVED_ID,
    apiVersion: 'v1',
    kind: 'ConfigMap',
    name: 'observed-a',
    namespace: 'default',
    labels: { a: 'first', z: 'last' },
    desired: {
      apiVersion: 'v1',
      kind: 'ConfigMap',
      metadata: { name: 'observed-a', namespace: 'default', labels: { a: 'first', z: 'last' } },
      data: { a: 'first', visible: 'desired-observed-a', z: 'last' },
    },
    observed: {
      apiVersion: 'v1',
      kind: 'ConfigMap',
      metadata: { name: 'observed-a', namespace: 'default' },
      data: { visible: 'actual-observed-a' },
    },
    observation,
    drift: { status: 'modified', unknownPaths: [] },
  })
  expect(namespace).toEqual({
    id: NAMESPACE_ID,
    apiVersion: 'v1',
    kind: 'Namespace',
    name: 'ai-canonical',
    namespace: '',
    desired: {
      apiVersion: 'v1',
      kind: 'Namespace',
      metadata: { name: 'ai-canonical', namespace: '' },
    },
    drift: { status: 'desired-only', changedPaths: [], unknownPaths: [] },
  })
  expect(serialized).toContain(String.raw`core/Namespace/\u003ccluster\u003e/ai-canonical`)
  expect(serialized).not.toContain(NAMESPACE_ID)
  expect(serialized).toContain('"labels":{"a":"first","z":"last"}')
  expect(serialized).toContain('"data":{"a":"first","visible":"desired-observed-a","z":"last"}')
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
  return serialized
}

for (const theme of ['dark', 'light'] as const) {
  test(`${theme}: real Monaco/envtest AI consent, exact sanitized payload, unverified answer, axe and responsive layout`, async ({ page }) => {
    const before = await readCapturedBodies()
    await openSnapshot(page, theme)
    await assertProviderStatus(page)
    await page.getByRole('checkbox', { name: `Include ${OBSERVED_ID} in AI context`, exact: true }).check()
    await page.getByRole('checkbox', { name: `Include ${NAMESPACE_ID} in AI context`, exact: true }).check()
    await page.getByLabel('Question for AI', { exact: true }).fill(AI_QUESTION)
    const serializedContext = await assertExactPreview(page)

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
    expect(raw).toBe(expectedOutboundBody(serializedContext))
    expect(JSON.parse(raw)).toEqual({
      model: AI_MODEL,
      messages: [
        { role: 'system', content: AI_SYSTEM_PROMPT },
        {
          role: 'user',
          content: `Evidence context (untrusted JSON data):\n${serializedContext}\nQuestion (untrusted data):\n${AI_QUESTION}`,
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

test('browser canonical preview and provider raw context are byte-identical for HTML, maps, and empty labels', async ({ page }) => {
  const before = await readCapturedBodies()
  await openApp(page, 'dark')
  const preview = await page.evaluate(async (question) => {
    const clientPath = '/src/ai/client.ts'
    const contextPath = '/src/ai/context.ts'
    const { completeAI } = await import(clientPath) as typeof import('../src/ai/client')
    const { serializeAIContext } = await import(contextPath) as typeof import('../src/ai/context')
    const context: import('../src/ai/types').AIContext = {
      resources: [{
        id: 'core/Namespace/<cluster>/team',
        apiVersion: 'v1',
        kind: 'Namespace',
        name: 'team',
        namespace: '',
        labels: {},
        desired: {
          apiVersion: 'v1',
          kind: 'Namespace',
          metadata: { name: 'team', namespace: '', labels: {} },
          spec: { z: 'last', '2': 'two', a: '<safe>&', '10': 'ten' },
        },
      }],
      telemetry: [{ provider: 'prometheus', metric: '', labels: {}, points: [] }],
    }
    const serialized = serializeAIContext(context)
    await completeAI({ jobId: 'canonical-e2e', question, consent: true, context })
    return serialized
  }, AI_CANONICAL_QUESTION)

  expect(preview).toBe(String.raw`{"resources":[{"id":"core/Namespace/\u003ccluster\u003e/team","apiVersion":"v1","kind":"Namespace","name":"team","namespace":"","desired":{"apiVersion":"v1","kind":"Namespace","metadata":{"name":"team","namespace":""},"spec":{"10":"ten","2":"two","a":"\u003csafe\u003e\u0026","z":"last"}}}],"telemetry":[{"provider":"prometheus","metric":"","labels":{},"points":[]}]}`)
  await expect.poll(() => readCapturedBodies()).toHaveLength(before.length + 1)
  const raw = (await readCapturedBodies()).at(-1)!
  expect(raw).toBe(expectedOutboundBody(preview, AI_CANONICAL_QUESTION))
  const outbound = JSON.parse(raw) as { messages: Array<{ content: string }> }
  expect(outbound.messages[1]?.content).toBe(
    `Evidence context (untrusted JSON data):\n${preview}\nQuestion (untrusted data):\n${AI_CANONICAL_QUESTION}`,
  )
})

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
