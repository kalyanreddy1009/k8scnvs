// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'

test('graph initializes while the Monaco editor chunk is still loading', async ({ page }) => {
  let releaseEditor: (() => void) | undefined
  const blocked = new Promise<void>((resolve) => { releaseEditor = resolve })
  await page.route('**/src/components/SourceEditor.tsx*', async (route) => {
    await blocked
    await route.continue()
  })
  await page.goto('/', { waitUntil: 'domcontentloaded' })

  await expect(page.locator('.react-flow__node')).toHaveCount(6)
  await expect(page.getByText('Loading YAML editor…')).toBeVisible()
  releaseEditor!()
  await expect(page.locator('.monaco-editor :is(.native-edit-context, textarea.inputarea)')).toBeAttached()
  await expect(page.locator('.react-flow__node')).toHaveCount(6)
})
