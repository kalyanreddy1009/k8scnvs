// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { analyzeAccessibility, openApp, replaceInEditor } from './helpers'

for (const theme of ['dark', 'light'] as const) {
  test(`${theme} simulations preserve source and stay simulated`, async ({ page }) => {
    test.setTimeout(120000)
    await openApp(page, theme)
    await replaceInEditor(page, 'replicas: 3', 'replicas: 5')
    await expect(page.locator('.change-summary')).toContainText('scaled from 3 to 5')
    await page.getByRole('button', { name: 'Simulation Lab', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Simulation Lab', exact: true })).toBeVisible()

    await page.getByLabel('Desired replicas').fill('6')
    await expect(page.locator('.simulation-explanation h2')).toContainText('5 to 6')
    await expect(page.locator('.simulation-explanation h2')).toContainText('1 expected Pod')
    await expect(page.locator('.simulation-badge')).toHaveText('Simulated')
    await analyzeAccessibility(page)

    const scenarios = [
      { label: 'Pod failure', text: 'expected replacement' },
      { label: 'Scheduling', text: 'no Nodes are declared' },
      { label: 'Networking', text: 'intended request path' },
      { label: 'Storage', text: 'has no PersistentVolumeClaim' },
      { label: 'Configuration errors', text: 'configuration review finds' },
    ] as const
    for (const scenario of scenarios) {
      await page.getByRole('radio', { name: scenario.label, exact: true }).check()
      await expect(page.locator('.simulation-explanation h2')).toContainText(scenario.text)
      await expect(page.locator('.simulation-badge')).toHaveText('Simulated')
      await expect(page.locator('.simulation-graph h3')).toHaveText('Simulated graph')
      await expect(page.locator('.simulation-nodes span').filter({ hasText: 'observed' })).toHaveCount(0)
      await expect(page.locator('.simulation-steps')).toContainText('Step 1')
      await analyzeAccessibility(page)
    }

    await page.getByRole('button', { name: 'Architecture Studio', exact: true }).click()
    await page.locator('.monaco-editor :is(.native-edit-context, textarea.inputarea)').focus()
    await page.locator('.monaco-editor :is(.native-edit-context, textarea.inputarea)').press('Control+f')
    await page.getByRole('textbox', { name: 'Find', exact: true }).fill('replicas: 5')
    await expect(page.locator('.view-line').filter({ hasText: 'replicas: 5' })).toBeVisible()
    await page.getByRole('textbox', { name: 'Find', exact: true }).press('Escape')
    await replaceInEditor(page, 'replicas: 5', 'replicas: [broken')
    await expect(page.locator('.stale-banner')).toBeVisible()
    await page.getByRole('button', { name: 'Simulation Lab', exact: true }).click()
    await expect(page.locator('.lab-notice')).toContainText('Current YAML is invalid or stale')
  })
}

test('simulation steps play on the stage, pause, and light the cards they are about', async ({ page }) => {
  test.setTimeout(120000)
  await openApp(page, 'dark')
  await replaceInEditor(page, 'replicas: 3', 'replicas: 5')
  await page.getByRole('button', { name: 'Simulation Lab', exact: true }).click()
  await page.getByLabel('Desired replicas').fill('6')
  const current = page.locator('.simulation-steps li[aria-current="step"]')

  await expect(current).toContainText('Step 1')
  await expect(current).toContainText('Step 2', { timeout: 6000 })

  await page.getByRole('button', { name: 'Pause steps' }).click()
  await page.waitForTimeout(3500)
  await expect(current).toContainText('Step 2')

  await page.locator('.simulation-steps > li').nth(2).getByRole('button').click()
  await expect(page.locator('.has-focus .react-flow__node.in-focus').first()).toBeVisible()
  await expect(current).toContainText('Step 3')
})

test('arrow keys move between the scenario choices', async ({ page }) => {
  await openApp(page, 'light')
  await page.getByRole('button', { name: 'Simulation Lab', exact: true }).click()
  await page.getByRole('radio', { name: 'Replica scaling', exact: true }).focus()

  await page.keyboard.press('ArrowRight')

  await expect(page.getByRole('radio', { name: 'Pod failure', exact: true })).toBeChecked()
  await expect(page.locator('.simulation-badge')).toHaveText('Simulated')
})
