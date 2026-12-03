import { expect, test } from '@playwright/test'
import { strToU8, zipSync } from 'fflate'
import { openApp } from './helpers'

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

test('imports a valid ZIP as cross-file YAML', async ({ page }) => {
  await openApp(page)
  const archive = zipSync({
    'deployment.yaml': strToU8(deployment),
    'service.yaml': strToU8(service),
  })
  await page.getByLabel('Choose a ZIP archive to import').setInputFiles({
    name: 'project.zip', mimeType: 'application/zip', buffer: Buffer.from(archive),
  })

  await expect(page.getByRole('tab', { name: 'deployment.yaml' })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'service.yaml' })).toBeVisible()
  await expect(page.locator('.react-flow__node')).toHaveCount(4)
  await expect(page.locator('.resource-edge.selector')).toHaveCount(1)
})

test('imports a real folder with relative paths', async ({ page }) => {
  await openApp(page)
  await page.getByLabel('Choose a folder to import').setInputFiles('testdata/folder')

  await expect(page.getByRole('tab', { name: 'folder/deployment.yaml' })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'folder/service.yaml' })).toBeVisible()
  await expect(page.locator('.resource-edge.selector')).toHaveCount(1)
})

test('rejects traversal without replacing the current project graph', async ({ page }) => {
  await openApp(page)
  const archive = zipSync({ '../outside.yaml': strToU8(service) })
  await page.getByLabel('Choose a ZIP archive to import').setInputFiles({
    name: 'traversal.zip', mimeType: 'application/zip', buffer: Buffer.from(archive),
  })

  await expect(page.locator('.topbar-notice')).toContainText('path traversal')
  await expect(page.locator('.react-flow__node')).toHaveCount(6)
  await expect(page.getByRole('tab', { name: /app\.yaml/ })).toBeVisible()
})

test('rejects a streamed zip bomb without replacing the graph', async ({ page }) => {
  await openApp(page)
  const archive = zipSync({ 'bomb.yaml': new Uint8Array(512 * 1024) })
  await page.getByLabel('Choose a ZIP archive to import').setInputFiles({
    name: 'bomb.zip', mimeType: 'application/zip', buffer: Buffer.from(archive),
  })

  await expect(page.locator('.topbar-notice')).toContainText('compression ratio')
  await expect(page.locator('.react-flow__node')).toHaveCount(6)
})
