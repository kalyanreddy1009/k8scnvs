// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { openApp, replaceInEditor } from './helpers'

for (const theme of ['dark', 'light'] as const) {
  test(`${theme}: groups, ordering, labels, and incremental layout`, async ({ page }) => {
    await openApp(page, theme)
    await replaceInEditor(page, 'replicas: 3', 'replicas: 25')

    const expand = page.getByRole('button', { name: 'Expand 25 expected Pods' })
    await expect(expand).toBeVisible()

    const deployment = page.locator('.react-flow__node').first()
    const secondNode = page.locator('.react-flow__node').nth(1)
    await page.keyboard.down('Control')
    await deployment.dragTo(secondNode)
    await page.keyboard.up('Control')

    const draggedTransform = await deployment.getAttribute('style')
    const viewportTransform = await page.locator('.react-flow__viewport').getAttribute('style')
    await replaceInEditor(page, 'replicas: 25', 'replicas: 26')
    await expect(deployment).toHaveAttribute('style', draggedTransform!)
    await expect(page.locator('.react-flow__viewport')).toHaveAttribute('style', viewportTransform!)

    await page.getByRole('button', { name: 'Expand 26 expected Pods' }).click()
    await expect(page.locator('.react-flow__node')).toHaveCount(29)
    const podNames = await page.locator('.react-flow__node').filter({ hasText: 'expected Pod' }).allTextContents()
    expect(podNames).toEqual(Array.from({ length: 26 }, (_, index) => expect.stringContaining(`expected Pod ${index + 1}`)))

    await expect(page.locator('.resource-edge.selector')).toHaveCount(26)
    await expect(page.getByText('inferred relationship')).toBeVisible()
    await expect(page.getByText('selector relationship')).toBeVisible()

    const labelRects = await page.locator('.resource-edge-label.selector').evaluateAll((labels) =>
      labels.map((label) => {
        const rect = label.getBoundingClientRect()
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }
      }),
    )
    const overlaps = labelRects.flatMap((left, leftIndex) =>
      labelRects.slice(leftIndex + 1).filter((right) =>
        left.left < right.right && left.right > right.left && left.top < right.bottom && left.bottom > right.top,
      ),
    )
    expect(overlaps).toEqual([])

    await page.setViewportSize({ width: 1000, height: 800 })
    await expect.poll(() => page.locator('.react-flow__viewport').getAttribute('style')).not.toBe(viewportTransform)
  })
}
