// SPDX-License-Identifier: AGPL-3.0-only
import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { analyzeAccessibility, openApp } from './helpers'

const sentinel = 'e2e-export-secret-sentinel'
const source = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  replicas: 1
  selector:
    matchLabels:
      app: web
  template:
    metadata:
      labels:
        app: web
    spec:
      containers:
        - name: web
          image: nginx:1.27
---
apiVersion: v1
kind: Service
metadata:
  name: web
spec:
  selector:
    app: web
  ports:
    - port: 80
---
apiVersion: v1
kind: Secret
metadata:
  name: credentials
stringData:
  token: ${sentinel}
`

async function openExport(page: Page) {
  await page.getByLabel('Export project and diagram').click()
}

async function exportDownload(page: Page, name: string) {
  await openExport(page)
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name, exact: true }).click()
  const download = await downloadPromise
  const path = await download.path()
  if (!path) throw new Error('Browser did not save the export')
  return { bytes: await readFile(path), fileName: download.suggestedFilename() }
}

test('exports real redacted files and confirms source/project Secrets', async ({ page }) => {
  test.setTimeout(90000)
  await openApp(page)
  await page.getByLabel('Choose a YAML manifest to import').setInputFiles({
    name: 'secret-export.yaml', mimeType: 'application/yaml', buffer: Buffer.from(source),
  })
  await expect(page.locator('.graph-state')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Secret declared credentials default' })).toBeVisible()

  const svg = await exportDownload(page, 'SVG diagram')
  const svgText = svg.bytes.toString('utf8')
  expect(svg.fileName).toMatch(/\.svg$/)
  expect(svgText).toContain('Application architecture')
  expect(svgText).toContain('Declared')
  expect(svgText).toContain('Expected')
  expect(svgText).toContain('credentials')
  expect(svgText).not.toContain(sentinel)
  expect(svgText).not.toContain('stringData')

  const png = await exportDownload(page, 'PNG diagram')
  expect(png.bytes.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  expect(png.bytes.readUInt32BE(16)).toBeGreaterThan(0)
  expect(png.bytes.readUInt32BE(20)).toBeGreaterThan(0)
  const distinctPixels = await page.evaluate(async (base64) => {
    const image = new Image()
    image.src = `data:image/png;base64,${base64}`
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const context = canvas.getContext('2d')!
    context.drawImage(image, 0, 0)
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data
    const colors = new Set<number>()
    for (let index = 0; index < pixels.length; index += 400) {
      colors.add((pixels[index]! << 16) | (pixels[index + 1]! << 8) | pixels[index + 2]!)
    }
    return colors.size
  }, png.bytes.toString('base64'))
  expect(distinctPixels).toBeGreaterThan(3)

  const pdf = await exportDownload(page, 'PDF diagram')
  const pdfText = pdf.bytes.toString('latin1')
  expect(pdfText.startsWith('%PDF-1.4')).toBe(true)
  expect(pdfText.trimEnd().endsWith('%%EOF')).toBe(true)
  expect(pdfText).toContain('/Type /Page')
  expect(pdfText).toContain('/Subtype /Image')
  expect(pdf.bytes.byteLength).toBeGreaterThan(1000)

  let dialogCount = 0
  page.on('dialog', () => { dialogCount += 1 })
  const inventory = await exportDownload(page, 'Resource inventory (JSON)')
  const inventoryJson = JSON.parse(inventory.bytes.toString('utf8'))
  expect(inventoryJson.format).toBe('k8scnvs-inventory-v1')
  expect(inventoryJson.resources.map((resource: { kind: string }) => resource.kind)).toContain('Secret')
  expect(inventory.bytes.toString('utf8')).not.toContain(sentinel)
  expect(inventory.bytes.toString('utf8')).not.toContain('stringData')

  const relationships = await exportDownload(page, 'Relationship data (JSON)')
  const relationshipJson = JSON.parse(relationships.bytes.toString('utf8'))
  expect(relationshipJson.format).toBe('k8scnvs-relationships-v1')
  expect(relationshipJson.relationships.length).toBeGreaterThan(0)
  expect(relationships.bytes.toString('utf8')).not.toContain(sentinel)
  expect(dialogCount).toBe(0)

  let downloadCount = 0
  page.on('download', () => { downloadCount += 1 })
  await openExport(page)
  const cancelledYamlDialog = page.waitForEvent('dialog')
  const cancelledYamlClick = page.getByRole('button', { name: 'Download YAML (current manifest)' }).click()
  const cancelledYaml = await cancelledYamlDialog
  expect(cancelledYaml.message()).toContain('Secret values')
  await cancelledYaml.dismiss()
  await cancelledYamlClick
  expect(downloadCount).toBe(0)

  const yamlDownload = page.waitForEvent('download')
  await openExport(page)
  const acceptedYamlDialog = page.waitForEvent('dialog')
  const acceptedYamlClick = page.getByRole('button', { name: 'Download YAML (current manifest)' }).click()
  const acceptedYaml = await acceptedYamlDialog
  await acceptedYaml.accept()
  await acceptedYamlClick
  const yaml = await yamlDownload
  expect(await readFile((await yaml.path())!, 'utf8')).toBe(source)
  expect(downloadCount).toBe(1)

  await openExport(page)
  const cancelledProjectDialog = page.waitForEvent('dialog')
  const cancelledProjectClick = page.getByRole('button', { name: 'Project configuration (JSON)', exact: true }).click()
  const cancelledProject = await cancelledProjectDialog
  expect(cancelledProject.message()).toContain('Secret values')
  await cancelledProject.dismiss()
  await cancelledProjectClick
  expect(downloadCount).toBe(1)

  await openExport(page)
  const projectDownload = page.waitForEvent('download')
  const acceptedProjectDialog = page.waitForEvent('dialog')
  const acceptedProjectClick = page.getByRole('button', { name: 'Project configuration (JSON)', exact: true }).click()
  const acceptedProject = await acceptedProjectDialog
  await acceptedProject.accept()
  await acceptedProjectClick
  const project = await projectDownload
  const projectJson = JSON.parse(await readFile((await project.path())!, 'utf8'))
  expect(projectJson.schemaVersion).toBe(2)
  expect(projectJson.viewMode).toBe('application')
  expect(projectJson.variants[0].files[0].source).toBe(source)
  expect(downloadCount).toBe(2)
})

for (const width of [375, 1280]) {
  for (const theme of ['dark', 'light'] as const) {
    test(`${width}px ${theme}: export menu accessibility`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 })
      await openApp(page, theme)
      await openExport(page)
      await expect(page.getByRole('button', { name: 'SVG diagram', exact: true })).toBeVisible()
      await analyzeAccessibility(page)
    })
  }
}
