// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { openApp } from './helpers'

test('explicit and unresolved references are inspectable in the graph', async ({ page }) => {
  await openApp(page)
  const source = `apiVersion: v1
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
kind: ServiceAccount
metadata:
  name: builder
---
apiVersion: v1
kind: Node
metadata:
  name: worker
`
  await page.getByLabel('Choose a YAML manifest to import').setInputFiles({
    name: 'references.yaml', mimeType: 'application/yaml', buffer: Buffer.from(source),
  })
  await expect(page.locator('.resource-edge.explicit')).toHaveCount(3)
  await page.getByRole('button', { name: 'Edge from /Pod/default/app to /ConfigMap/default/settings' }).click()
  await expect(page.getByText('Why this relationship exists')).toBeVisible()
  await expect(page.locator('.edge-inspector')).toContainText('references ConfigMap')

  const missing = source.replace('name: settings\n---\napiVersion: v1\nkind: ServiceAccount', 'name: missing\n---\napiVersion: v1\nkind: ServiceAccount')
  await page.getByLabel('Choose a YAML manifest to import').setInputFiles({
    name: 'missing.yaml', mimeType: 'application/yaml', buffer: Buffer.from(missing),
  })
  await expect(page.locator('.resource-edge.unresolved')).toHaveCount(1)
  await expect(page.locator('.react-flow__node[data-id*="unresolved"]')).toContainText('not found in this project')
  const unresolvedEdge = page.locator('.react-flow__edge').filter({ has: page.locator('.resource-edge.unresolved') })
  await unresolvedEdge.focus()
  await unresolvedEdge.press('Enter')
  await expect(page.locator('.edge-inspector')).toContainText('not found in this project')
})

test('StatefulSet ordinals, claims, and DaemonSet empty Node sets are visible', async ({ page }) => {
  await openApp(page)
  const statefulset = `apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: db
spec:
  replicas: 2
  serviceName: db
  selector:
    matchLabels:
      app: db
  volumeClaimTemplates:
    - metadata:
        name: data
      spec:
        accessModes: [ReadWriteOnce]
        resources:
          requests:
            storage: 1Gi
  template:
    metadata:
      labels:
        app: db
    spec:
      containers: []
`
  await page.getByLabel('Choose a YAML manifest to import').setInputFiles({
    name: 'statefulset.yaml', mimeType: 'application/yaml', buffer: Buffer.from(statefulset),
  })
  await expect(page.getByRole('button', { name: 'db-0 expected', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'db-1 expected', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'data-db-0 expected', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'data-db-1 expected', exact: true })).toBeVisible()

  const daemonset = `apiVersion: apps/v1
kind: DaemonSet
metadata:
  name: agent
spec:
  selector:
    matchLabels:
      app: agent
  template:
    metadata:
      labels:
        app: agent
    spec:
      containers: []
`
  await page.getByLabel('Choose a YAML manifest to import').setInputFiles({
    name: 'daemonset.yaml', mimeType: 'application/yaml', buffer: Buffer.from(daemonset),
  })
  await expect(page.locator('.workspace .resource-row-name').filter({ hasText: 'expected Pod' })).toHaveCount(0)
  await page.getByRole('button', { name: /Diagnostics/ }).click()
  await expect(page.locator('.diagnostics-panel')).toContainText('no declared eligible Nodes')
})
