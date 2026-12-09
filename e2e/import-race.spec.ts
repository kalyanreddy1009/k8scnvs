// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { openApp } from './helpers'

test('an import cannot overwrite edits made while its file read is pending', async ({ page }) => {
  await openApp(page)
  await page.evaluate(() => {
    const nativeText = File.prototype.text
    File.prototype.text = function () {
      const result = nativeText.call(this)
      return new Promise((resolve) => setTimeout(() => resolve(result), 500))
    }
  })
  const edited = 'apiVersion: v1\nkind: Pod\nmetadata:\n  name: edit-during-import\nspec:\n  containers: []\n'

  await page.getByLabel('Choose a YAML manifest to import').setInputFiles({
    name: 'replacement.yaml',
    mimeType: 'application/yaml',
    buffer: Buffer.from('apiVersion: v1\nkind: Pod\nmetadata:\n  name: replacement\nspec:\n  containers: []\n'),
  })
  await page.evaluate(async (source) => {
    const { useWorkspaceStore } = await import('/src/store/workspace.ts')
    useWorkspaceStore.getState().setSource(source)
  }, edited)

  await expect(page.getByText('Import cancelled because the workspace changed while reading. Your newer edits were preserved; retry the import.')).toBeVisible()
  expect(await page.evaluate(async () => {
    const { useWorkspaceStore } = await import('/src/store/workspace.ts')
    return useWorkspaceStore.getState().source
  })).toBe(edited)
})
