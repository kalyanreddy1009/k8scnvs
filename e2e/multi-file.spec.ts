// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { analyzeAccessibility, openApp, replaceInEditor } from './helpers'

const deployment = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: storefront
  namespace: boutique
spec:
  replicas: 1
  selector:
    matchLabels:
      app: storefront
  template:
    metadata:
      labels:
        app: storefront
    spec:
      containers:
        - name: app
          image: nginx:1.27
`

const service = `apiVersion: v1
kind: Service
metadata:
  name: storefront
  namespace: boutique
spec:
  selector:
    app: storefront
  ports:
    - port: 80
`

test('multi-file tabs connect resources and preserve the graph viewport', async ({ page }) => {
  await openApp(page)
  await page.getByLabel('Choose a YAML manifest to import').setInputFiles({
    name: 'deployment.yaml', mimeType: 'application/yaml', buffer: Buffer.from(deployment),
  })
  await expect(page.locator('.react-flow__node')).toHaveCount(3)
  await page.getByRole('button', { name: 'New YAML file' }).click()
  await expect(page.getByRole('tab', { name: /untitled-1\.yaml/ })).toHaveAttribute('aria-selected', 'true')
  await replaceInEditor(page, '# New manifest', service)
  await expect(page.locator('.react-flow__node')).toHaveCount(4)
  await expect(page.locator('.resource-edge.selector')).toHaveCount(1)

  const viewport = await page.locator('.react-flow__viewport').getAttribute('style')
  await page.getByRole('tab', { name: 'deployment.yaml' }).click()
  await expect(page.getByRole('tab', { name: 'deployment.yaml' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('.react-flow__viewport')).toHaveAttribute('style', viewport!)
  await expect(page.locator('.monaco-editor')).toContainText('Deployment')

  await page.getByRole('tab', { name: /untitled-1\.yaml/ }).click()
  await replaceInEditor(page, 'app: storefront', 'app: missing')
  await expect(page.locator('.resource-edge.selector')).toHaveCount(0)
  await expect(page.locator('.diagnostics-summary')).toContainText('1 warnings')
  await analyzeAccessibility(page)
})

test('duplicate diagnostics name both files', async ({ page }) => {
  await openApp(page)
  const pod = 'apiVersion: v1\nkind: Pod\nmetadata:\n  name: shared\n'
  await page.getByLabel('Choose a YAML manifest to import').setInputFiles({
    name: 'resource.yaml', mimeType: 'application/yaml', buffer: Buffer.from(pod),
  })
  await page.getByRole('button', { name: 'New YAML file' }).click()
  await replaceInEditor(page, '# New manifest', pod)

  await expect(page.locator('.react-flow__node')).toHaveCount(1)
  await page.getByRole('button', { name: /Diagnostics/ }).click()
  await expect(page.locator('.diagnostics-panel')).toContainText('resource.yaml at line 1')
  await expect(page.locator('.diagnostics-panel')).toContainText('manifests/untitled-1.yaml at line 1')
})
