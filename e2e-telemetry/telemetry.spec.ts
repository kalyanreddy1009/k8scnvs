// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { analyzeAccessibility, openApp } from '../e2e/helpers'
import type { TelemetryProviderId } from '../src/telemetry/types'

const labels = 'source="web",destination="kubernetes",namespace="default"'
const unnamedResultLabel = 'Unnamed function result'
const providerCases = [
  {
    provider: 'prometheus',
    counter: 'demo_direct_requests_total',
    histogram: 'demo_direct_request_duration_seconds_bucket',
  },
  {
    provider: 'opentelemetry',
    counter: 'demo_otel_requests_total',
    histogram: 'demo_otel_request_duration_seconds_bucket',
  },
] as const

async function openObservedSnapshot(page: Page, theme: 'dark' | 'light') {
  await openApp(page, theme)
  await page.getByRole('button', { name: 'Cluster Explorer', exact: true }).click()
  await page.getByLabel('Choose kubeconfig file').setInputFiles(process.env.K8SCNVS_ENVTEST_KUBECONFIG!)
  await expect(page.getByText('Loaded 1 context without storing the kubeconfig.')).toBeVisible()
  await page.getByRole('button', { name: 'Read cluster snapshot', exact: true }).click()
  await expect(page.getByText('Observed 12 resources from the selected API server.')).toBeVisible()
  await expect(page.locator('.observed-node')).toHaveCount(12)
  await expect(page.locator('.observed-edge')).toHaveCount(5)
  await expect(page.locator('[aria-label="Observed Service default/web"]')).toHaveCount(1)
  await expect(page.locator('[aria-label="Observed Service default/kubernetes"]')).toHaveCount(1)
  await expect(page.locator('.cluster-workbench')).not.toContainText('ENVTEST-SECRET-CANARY-5bd1')
}

async function selectProvider(page: Page, provider: TelemetryProviderId) {
  const selector = page.getByRole('combobox', { name: 'Telemetry provider', exact: true })
  await expect(selector).toBeEnabled()
  await expect(selector.locator('option')).toHaveCount(2)
  await selector.selectOption(provider)
  await expect(selector).toHaveValue(provider)
  await expect(page.locator('.telemetry-destination code')).toHaveText(process.env.K8SCNVS_TEST_PROMETHEUS_ORIGIN!)
}

async function runRangeQuery(page: Page, query: string) {
  await page.getByRole('combobox', { name: 'Recording window', exact: true }).selectOption('60')
  await expect(page.getByRole('spinbutton', { name: 'Step (seconds)', exact: true })).toHaveValue('15')
  await page.getByRole('textbox', { name: 'PromQL query', exact: true }).fill(query)
  await page.getByRole('button', { name: 'Run telemetry query', exact: true }).click()
}

async function assertProvenance(page: Page, provider: TelemetryProviderId) {
  const entries = page.locator('.telemetry-provenance > div')
  await expect(entries).toHaveCount(5)
  await expect(entries.nth(0).locator('dt')).toHaveText('Provider')
  await expect(entries.nth(0).locator('dd')).toHaveText(provider)
  await expect(entries.nth(4).locator('dd')).toHaveText('15s')
  const start = await entries.nth(2).locator('dd').innerText()
  const end = await entries.nth(3).locator('dd').innerText()
  expect(Number.isFinite(Date.parse(start))).toBe(true)
  expect(Number.isFinite(Date.parse(end))).toBe(true)
  expect(Date.parse(end) - Date.parse(start)).toBe(60_000)
}

async function assertActualSeries(page: Page, metric: string) {
  const table = page.locator('.telemetry-table-scroll')
  await expect(table).toBeVisible()
  const rows = table.locator('tbody tr')
  await expect(rows.first()).toBeVisible()
  const seriesCount = await rows.count()
  expect(seriesCount).toBeGreaterThan(0)
  const row = rows.filter({ has: page.getByText(metric, { exact: true }) }).first()
  await expect(row).toBeVisible()
  await expect(row.getByText('source=web', { exact: true })).toBeVisible()
  await expect(row.getByText('destination=kubernetes', { exact: true })).toBeVisible()
  await expect(row.getByText('namespace=default', { exact: true })).toBeVisible()
  const points = row.locator('.telemetry-points li')
  await expect(points.first()).toBeVisible()
  const pointCount = await points.count()
  expect(pointCount).toBeGreaterThan(0)
  const latestText = await points.last().locator('span').innerText()
  const latest = Number(latestText)
  expect(Number.isFinite(latest)).toBe(true)
  expect(latest).toBeGreaterThan(0)
  return { seriesCount, pointCount, latest, latestText }
}

async function assertDirectionalOverlay(page: Page, provider: TelemetryProviderId, metric: string, value: string) {
  const edge = page.locator('.telemetry-edge')
  await expect(edge).toHaveCount(1)
  await expect(edge).not.toHaveClass(/animated/)
  await expect(edge).toHaveAttribute('aria-label', new RegExp(`Measured telemetry from ${provider}, metric ${metric}, at .+, value `))
  await expect(edge).toContainText(`${provider} ${metric}: ${value}`)
  const path = edge.locator('.react-flow__edge-path')
  await expect(path).toHaveCSS('stroke-dasharray', /7px,? 5px/)
  await expect(path).toHaveCSS('animation-name', 'none')
  expect(await path.getAttribute('marker-end')).toMatch(/arrowclosed/i)
  await expect(page.locator('.observed-edge')).toHaveCount(5)
  await expect(page.locator('[aria-label="Observed Service default/web"]')).toHaveCount(1)
  await expect(page.locator('[aria-label="Observed Service default/kubernetes"]')).toHaveCount(1)
}

for (const theme of ['dark', 'light'] as const) {
  for (const { provider, counter, histogram } of providerCases) {
    test(`${theme} ${provider}: real PromQL rate, histogram, empty result, accessibility and responsive telemetry`, async ({ page }) => {
      await openObservedSnapshot(page, theme)
      await selectProvider(page, provider)

      const rateQuery = `rate(${counter}{${labels}}[15s])`
      await runRangeQuery(page, rateQuery)
      await assertProvenance(page, provider)
      const rateEvidence = await assertActualSeries(page, unnamedResultLabel)
      await assertDirectionalOverlay(page, provider, unnamedResultLabel, rateEvidence.latestText)
      console.log(`REAL BROWSER RATE theme=${theme} provider=${provider} metric="" display="${unnamedResultLabel}" source=${counter} queryWindow=15s series=${rateEvidence.seriesCount} points=${rateEvidence.pointCount} latest=${rateEvidence.latest} telemetryEdges=1 observedEdges=5 window=60s step=15s`)

      await runRangeQuery(page, `${histogram}{${labels},le="0.1"}`)
      await assertProvenance(page, provider)
      const histogramEvidence = await assertActualSeries(page, histogram)
      await assertDirectionalOverlay(page, provider, histogram, histogramEvidence.latestText)
      console.log(`REAL BROWSER HISTOGRAM theme=${theme} provider=${provider} metric=${histogram} series=${histogramEvidence.seriesCount} points=${histogramEvidence.pointCount} latest=${histogramEvidence.latest}`)

      for (const width of [375, 1280]) {
        await page.setViewportSize({ width, height: width === 375 ? 740 : 900 })
        await expect(page.locator('.telemetry-table-scroll')).toBeVisible()
        const overflow = await page.evaluate(() => ({
          viewport: window.innerWidth,
          content: document.documentElement.scrollWidth,
        }))
        expect(overflow.content, `${width}px document overflow`).toBeLessThanOrEqual(overflow.viewport)
        await expect(page.locator('.telemetry-edge')).toHaveCount(1)
        await expect(page.locator('.observed-edge')).toHaveCount(5)
      }
      await analyzeAccessibility(page)

      await runRangeQuery(page, `demo_no_such_metric{${labels}}`)
      await expect(page.getByText('No series returned; observed traffic unavailable. This is not a claim of healthy zero traffic.', { exact: true })).toBeVisible()
      await expect(page.locator('.telemetry-table-scroll')).toHaveCount(0)
      await expect(page.locator('.telemetry-edge')).toHaveCount(0)
      await expect(page.locator('.observed-edge')).toHaveCount(5)
      await assertProvenance(page, provider)
      await expect(page.locator('.cluster-workbench')).not.toContainText('ENVTEST-SECRET-CANARY-5bd1')
    })
  }
}
