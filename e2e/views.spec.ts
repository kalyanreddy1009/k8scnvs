// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { openApp } from './helpers'

const source = `apiVersion: apps/v1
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
---
apiVersion: v1
kind: Service
metadata:
  name: storefront
  namespace: boutique
spec:
  selector:
    app: storefront
  ports:
    - port: 80
---
apiVersion: v1
kind: Pod
metadata:
  name: app
spec:
  serviceAccountName: builder
  nodeName: worker
  volumes:
    - name: config
      configMap:
        name: settings
    - name: data
      persistentVolumeClaim:
        claimName: data
  containers:
    - name: app
      image: nginx:1.27
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: settings
---
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: data
---
apiVersion: v1
kind: ServiceAccount
metadata:
  name: builder
---
apiVersion: v1
kind: Node
metadata:
  name: worker
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: worker-settings
  namespace: worker
`

for (const theme of ['dark', 'light'] as const) {
test(`${theme}: all seven views share IDs, filters, boundaries, highlighting, and persisted positions`, async ({ page }) => {
  await openApp(page, theme)
  await page.getByLabel('Choose a YAML manifest to import').setInputFiles({
    name: 'views.yaml', mimeType: 'application/yaml', buffer: Buffer.from(source),
  })
  const view = page.getByLabel('Graph view')
  await expect(view).toHaveValue('application')
  await expect(page.locator('.graph-state')).toHaveCount(0)
  const serviceNode = page.locator('[data-id="/Service/boutique/storefront"]')
  const initialServicePosition = await serviceNode.evaluate((element) => element.style.transform)
  const serviceBounds = await serviceNode.boundingBox()
  await page.mouse.move(serviceBounds!.x + 40, serviceBounds!.y + 30)
  await page.mouse.down()
  await page.mouse.move(serviceBounds!.x + 400, serviceBounds!.y + 300, { steps: 6 })
  await page.mouse.up()
  const servicePosition = await serviceNode.evaluate((element) => element.style.transform)
  expect(servicePosition).not.toBe(initialServicePosition)
  await serviceNode.focus()
  await serviceNode.press('Enter')
  await expect(page.getByRole('complementary', { name: 'Selection inspector' })).toBeVisible()

  await view.selectOption('network')
  await expect(page.locator('.resource-edge.selector')).toHaveCount(1)
  await expect.poll(() => serviceNode.evaluate((element) => element.style.transform)).toBe(servicePosition)
  await view.selectOption('workload')
  await expect(page.locator('[data-id="/Service/boutique/storefront"]')).toHaveCount(0)
  await expect(page.getByRole('complementary', { name: 'Selection inspector' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'storefront · expected ReplicaSet expected · 1 replicas' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'storefront · expected Pod 1 expected' })).toBeVisible()
  await view.selectOption('application')
  await expect(page.locator('.graph-state')).toHaveCount(0)
  await expect.poll(() => serviceNode.evaluate((element) => element.style.transform)).toBe(servicePosition)

  await view.selectOption('cluster')
  await expect(page.getByRole('button', { name: 'Node declared worker Cluster scoped' })).toBeVisible()
  await page.getByRole('button', { name: 'Collapse worker', exact: true }).click()
  await view.selectOption('application')
  await expect(page.locator('[data-id="/Pod/default/app"]')).toBeVisible()
  await view.selectOption('cluster')
  await page.getByRole('button', { name: 'Expand worker', exact: true }).click()
  await view.selectOption('storage')
  await expect(page.getByRole('button', { name: 'PersistentVolumeClaim declared data default' })).toBeVisible()
  await view.selectOption('security')
  await expect(page.getByRole('button', { name: 'ServiceAccount declared builder default' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'ConfigMap declared settings default' })).toBeVisible()

  await view.selectOption('namespace')
  await expect(page.locator('.namespace-boundary')).toHaveCount(4)
  await page.locator('[data-id="/Pod/default/app"]').focus()
  await page.locator('[data-id="/Pod/default/app"]').press('Enter')
  await expect(page.getByRole('complementary', { name: 'Selection inspector' })).toBeVisible()
  await page.getByRole('button', { name: 'Collapse default', exact: true }).click()
  await expect(page.locator('[data-id="/Pod/default/app"]')).toHaveCount(0)
  await expect(page.getByRole('complementary', { name: 'Selection inspector' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Expand default', exact: true }).click()
  await expect(page.locator('[data-id="/Pod/default/app"]')).toBeVisible()

  await page.getByRole('button', { name: 'Collapse worker', exact: true }).click()
  await expect(page.locator('[data-id="/ConfigMap/worker/worker-settings"]')).toHaveCount(0)
  await view.selectOption('cluster')
  await expect(page.getByRole('button', { name: 'Node declared worker Cluster scoped' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Collapse worker', exact: true })).toBeVisible()
  await view.selectOption('namespace')
  await page.getByRole('button', { name: 'Expand worker', exact: true }).click()
  await expect(page.locator('[data-id="/ConfigMap/worker/worker-settings"]')).toBeVisible()

  const viewportBeforeEmptyFilter = await page.locator('.react-flow__viewport').getAttribute('style')
  await page.getByLabel('Filter graph resources').fill('no-such-resource')
  await expect(page.getByText('No resources match this view or filter')).toBeVisible()
  await page.getByLabel('Filter graph resources').fill('')
  await expect.poll(() => serviceNode.evaluate((element) => element.style.transform)).toBe(servicePosition)
  await expect(page.locator('.react-flow__viewport')).toHaveAttribute('style', viewportBeforeEmptyFilter!)

  await page.getByLabel('Filter graph resources').fill('settings')
  await expect(page.locator('[data-id="/ConfigMap/default/settings"]')).toBeVisible()
  await expect(page.locator('[data-id="/Pod/default/app"]')).toHaveCount(0)
  await page.getByLabel('Filter graph resources').fill('')
  await expect(page.locator('[data-id="/Pod/default/app"]')).toBeVisible()

  await page.getByLabel('Highlight relationship type').selectOption('selector')
  await expect(page.locator('.resource-edge.explicit.dimmed').first()).toBeVisible()
  await expect(page.locator('.resource-edge.selector.dimmed')).toHaveCount(0)

  await view.selectOption('network')
  await expect.poll(() => page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('k8scnvs-projects')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    try {
      const projects = await new Promise<Array<{ viewMode?: string }>>((resolve, reject) => {
        const request = database.transaction('projects', 'readonly').objectStore('projects').getAll()
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      return projects.some((project) => project.viewMode === 'network')
    } finally {
      database.close()
    }
  })).toBe(true)
  await page.reload()
  await expect(page.getByLabel('Graph view')).toHaveValue('network')
})
}
