// SPDX-License-Identifier: AGPL-3.0-only
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'

export type Theme = 'dark' | 'light'

export async function openApp(page: Page, theme: Theme = 'dark') {
  await page.goto('/')
  await expect(page.locator('.monaco-editor .native-edit-context')).toBeAttached()
  await page.locator('.monaco-editor .view-line').first().click()
  if (theme === 'light') {
    const toggle = page.getByRole('button', { name: 'Switch to light theme' })
    if (await toggle.isVisible()) await toggle.click()
  } else {
    const toggle = page.getByRole('button', { name: 'Switch to dark theme' })
    if (await toggle.isVisible()) await toggle.click()
  }
  await expect(page.locator('.react-flow__node')).toHaveCount(6)
  await expect(page.locator('.graph-state')).toHaveCount(0)
}

export async function replaceInEditor(page: Page, find: string, replacement: string) {
  const editor = page.locator('.monaco-editor .native-edit-context')
  await editor.focus()
  await editor.press('Control+h')
  const findInput = page.getByRole('textbox', { name: 'Find', exact: true })
  await findInput.fill(find)
  const replaceInput = page.getByRole('textbox', { name: 'Replace', exact: true })
  await replaceInput.fill(replacement)
  await replaceInput.press('Control+Alt+Enter')
  await replaceInput.press('Escape')
}

export async function replaceOccurrenceInEditor(page: Page, find: string, replacement: string, occurrence = 1) {
  const editor = page.locator('.monaco-editor .native-edit-context')
  await editor.focus()
  await editor.press('Control+h')
  const findInput = page.getByRole('textbox', { name: 'Find', exact: true })
  await findInput.fill(find)
  for (let index = 1; index < occurrence; index += 1) await findInput.press('Enter')
  const replaceInput = page.getByRole('textbox', { name: 'Replace', exact: true })
  await replaceInput.fill(replacement)
  await replaceInput.press('Enter')
  await replaceInput.press('Escape')
}

export async function importManifest(page: Page, path: string) {
  await page.getByLabel('Choose a YAML manifest to import').setInputFiles(path)
}

export async function analyzeAccessibility(page: Page) {
  const results = await new AxeBuilder({ page }).analyze()
  expect(results.violations.map((violation) => ({
    id: violation.id,
    targets: violation.nodes.map((node) => ({ target: node.target, summary: node.failureSummary })),
  }))).toEqual([])
}
