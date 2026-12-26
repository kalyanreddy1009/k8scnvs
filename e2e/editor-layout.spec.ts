// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import type { Locator } from '@playwright/test'
import { openApp } from './helpers'

async function box(locator: Locator) {
  const bounds = await locator.boundingBox()
  if (!bounds) throw new Error('The element is not on the page.')
  return bounds
}

test('the editor moves beside the diagram, hides, comes back and stays where it was put', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openApp(page)
  const diagram = page.locator('.graph-panel')
  const editor = page.locator('.source-editor')
  expect((await box(editor)).y).toBeGreaterThan((await box(diagram)).y)

  await page.getByRole('button', { name: 'Editor beside the diagram' }).click()
  // Retried whole: the editor is loaded lazily, and for a moment neither its frame nor the editor has a box.
  const expectEditorBeside = () => expect(async () => {
    expect((await box(editor)).x).toBeGreaterThan((await box(diagram)).x)
  }).toPass({ timeout: 12_000 })
  await expectEditorBeside()

  await page.reload()
  await expect(editor).toBeVisible()
  await expectEditorBeside()

  await page.getByRole('button', { name: 'Diagram only' }).click()
  await expect(editor).toBeHidden()
  await page.getByRole('button', { name: 'Skip to YAML editor' }).focus()
  await page.keyboard.press('Enter')
  await expect(editor).toBeVisible()
})

test('the bar between the diagram and the editor resizes by dragging and by keyboard', async ({ page }) => {
  await openApp(page)
  const diagram = page.locator('.graph-panel')
  const bar = page.getByRole('separator', { name: 'Resize the diagram and editor' })
  const before = await box(diagram)
  const handle = await box(bar)

  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
  await page.mouse.down()
  await page.mouse.move(handle.x + handle.width / 2, handle.y - 100, { steps: 5 })
  await page.mouse.up()
  await expect.poll(async () => (await box(diagram)).height).toBeLessThan(before.height - 60)

  await bar.focus()
  await page.keyboard.press('End')
  await expect(bar).toHaveAttribute('aria-valuenow', '80')
  await page.keyboard.press('ArrowUp')
  await expect(bar).toHaveAttribute('aria-valuenow', '76')
  await bar.dblclick()
  await expect(bar).toHaveAttribute('aria-valuenow', '62')
})
