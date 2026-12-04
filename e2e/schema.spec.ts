import { expect, test } from '@playwright/test'
import { openApp } from './helpers'

test('Monaco offers schema completion and formats YAML', async ({ page }) => {
  await openApp(page)
  const editor = page.locator('.monaco-editor textarea.ime-text-area')
  await editor.focus()
  await editor.press('Control+f')
  await page.getByRole('textbox', { name: 'Find', exact: true }).fill('replicas: 3')
  await page.getByRole('textbox', { name: 'Find', exact: true }).press('Escape')
  await page.evaluate(async () => {
    const monaco = await import('/node_modules/monaco-editor/esm/vs/editor/editor.api.js')
    const editor = monaco.editor.getEditors()[0]!
    editor.setPosition({ lineNumber: 9, column: 6 })
    editor.trigger('e2e', 'type', { text: '\n  ' })
    editor.trigger('e2e', 'editor.action.triggerSuggest', {})
  })
  await expect(page.locator('.suggest-widget')).toBeVisible()
  await expect(page.locator('.suggest-widget')).toContainText('strategy')
  await expect(page.locator('.suggest-widget')).toContainText('template')
  await editor.press('Escape')

  const unformatted = '# retained\napiVersion: v1\nkind: Pod\nmetadata:\n    name: web\nspec:\n  containers: []\n'
  page.once('dialog', (dialog) => dialog.accept())
  await page.getByLabel('Choose a YAML manifest to import').setInputFiles({
    name: 'unformatted.yaml', mimeType: 'application/yaml', buffer: Buffer.from(unformatted),
  })
  await expect(page.locator('.monaco-editor textarea.ime-text-area')).toBeVisible()
  await page.evaluate(async () => {
    const monaco = await import('/node_modules/monaco-editor/esm/vs/editor/editor.api.js')
    monaco.editor.getEditors()[0]!.trigger('e2e', 'editor.action.formatDocument', {})
  })
  await expect.poll(() => page.evaluate(async () => {
    const { useWorkspaceStore } = await import('/src/store/workspace.ts')
    return useWorkspaceStore.getState().source
  })).toBe('# retained\napiVersion: v1\nkind: Pod\nmetadata:\n  name: web\nspec:\n  containers: []\n')
})

test('validation, completion, formatting, and unknown resources work offline', async ({ page }) => {
  const externalRequests: string[] = []
  await page.route('**/*', (route) => {
    const url = route.request().url()
    if (/^https?:/.test(url) && !url.startsWith('http://127.0.0.1:5173')) externalRequests.push(url)
    return route.continue()
  })
  await openApp(page)
  await page.evaluate(async () => {
    await import('/node_modules/monaco-editor/esm/vs/editor/editor.api.js')
    await import('/src/workers/layoutEngine.ts')
    const { validateManifestSchemas } = await import('/src/schema/schema.ts')
    const source = 'apiVersion: v1\nkind: Pod\nmetadata:\n  name: preload\nspec:\n  containers: []\n'
    await Promise.all([
      validateManifestSchemas(source, 'preload.yaml'),
      validateManifestSchemas('apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: preload\n', 'deployment.yaml'),
      validateManifestSchemas('apiVersion: v1\nkind: Service\nmetadata:\n  name: preload\n', 'service.yaml'),
    ])
    const { useWorkspaceStore } = await import('/src/store/workspace.ts')
    useWorkspaceStore.getState().importSource('preload.yaml', source)
    useWorkspaceStore.getState().analyzeNow()
  })
  await page.waitForFunction(async () => {
    const { useWorkspaceStore } = await import('/src/store/workspace.ts')
    return useWorkspaceStore.getState().schemaStatus === 'ready'
  })
  await page.context().setOffline(true)

  const invalidPod = 'apiVersion: v1\nkind: Pod\nmetadata:\n  name: web\nspec:\n  containers: wrong\n'
  await page.getByLabel('Choose a YAML manifest to import').setInputFiles({
    name: 'pod.yaml', mimeType: 'application/yaml', buffer: Buffer.from(invalidPod),
  })
  await page.getByRole('button', { name: /Diagnostics/ }).click()
  await expect(page.locator('.diagnostics-panel')).toContainText('Kubernetes v1.34.12 schema')

  const custom = 'apiVersion: example.com/v1\nkind: Widget\nmetadata:\n  name: custom\nspec:\n  anything: true\n'
  await page.getByLabel('Choose a YAML manifest to import').setInputFiles({
    name: 'widget.yaml', mimeType: 'application/yaml', buffer: Buffer.from(custom),
  })
  await expect(page.locator('.diagnostics-panel')).toContainText('schema unavailable')
  await expect(page.locator('.react-flow__node')).toHaveCount(1)
  await expect(page.locator('.stale-banner')).toHaveCount(0)

  const completable = 'apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: web\nspec:\n  \n'
  await page.getByLabel('Choose a YAML manifest to import').setInputFiles({
    name: 'completion.yaml', mimeType: 'application/yaml', buffer: Buffer.from(completable),
  })
  await page.evaluate(async () => {
    const monaco = await import('/node_modules/monaco-editor/esm/vs/editor/editor.api.js')
    const editor = monaco.editor.getEditors()[0]!
    editor.setPosition({ lineNumber: 6, column: 3 })
    editor.trigger('e2e', 'editor.action.triggerSuggest', {})
  })
  await expect(page.locator('.suggest-widget')).toContainText('replicas')
  await page.locator('.monaco-editor textarea.ime-text-area').press('Escape')
  await page.evaluate(async () => {
    const monaco = await import('/node_modules/monaco-editor/esm/vs/editor/editor.api.js')
    monaco.editor.getEditors()[0]!.trigger('e2e', 'editor.action.formatDocument', {})
  })
  expect(externalRequests).toEqual([])
})
