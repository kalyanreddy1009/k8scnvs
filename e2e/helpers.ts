// SPDX-License-Identifier: AGPL-3.0-only
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'

export type Theme = 'dark' | 'light'

export async function openApp(page: Page, theme: Theme = 'dark') {
  await page.goto('/')
  await expect(page.locator('.monaco-editor :is(.native-edit-context, textarea.inputarea)')).toBeAttached()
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

// Playwright's fill() inserts a non-breaking space after a line break in WebKit; typing and pasting do not.
async function setReplacement(input: Locator, value: string) {
  await input.evaluate((element, text) => {
    (element as HTMLTextAreaElement).value = text
    element.dispatchEvent(new InputEvent('input', { bubbles: true }))
  }, value)
}

/** The canvas position once any fit animation has finished. */
export async function settledViewport(page: Page): Promise<string> {
  const viewport = page.locator('.react-flow__viewport')
  let previous: string | null = null
  await expect.poll(async () => {
    const current = await viewport.getAttribute('style')
    const settled = current === previous
    previous = current
    return settled
  }, { intervals: [400] }).toBe(true)
  return previous!
}

export async function replaceInEditor(page: Page, find: string, replacement: string) {
  const editor = page.locator('.monaco-editor :is(.native-edit-context, textarea.inputarea)')
  await editor.focus()
  await editor.press('Control+h')
  const findInput = page.getByRole('textbox', { name: 'Find', exact: true })
  await findInput.fill(find)
  await expect(page.locator('.find-widget .matchesCount')).toContainText(' of ')
  const replaceInput = page.getByRole('textbox', { name: 'Replace', exact: true })
  await setReplacement(replaceInput, replacement)
  await replaceInput.press('Control+Alt+Enter')
  await replaceInput.press('Escape')
}

export async function replaceOccurrenceInEditor(page: Page, find: string, replacement: string, occurrence = 1) {
  const editor = page.locator('.monaco-editor :is(.native-edit-context, textarea.inputarea)')
  await editor.focus()
  await editor.press('Control+h')
  const findInput = page.getByRole('textbox', { name: 'Find', exact: true })
  await findInput.fill(find)
  await expect(page.locator('.find-widget .matchesCount')).toContainText(' of ')
  for (let index = 1; index < occurrence; index += 1) await findInput.press('Enter')
  const replaceInput = page.getByRole('textbox', { name: 'Replace', exact: true })
  await setReplacement(replaceInput, replacement)
  await replaceInput.press('Enter')
  await replaceInput.press('Escape')
}

export async function importManifest(page: Page, path: string) {
  await page.getByLabel('Choose a YAML manifest to import').setInputFiles(path)
}

export async function analyzeAccessibility(page: Page) {
  // axe crashes Playwright's Firefox 159 build on this page. The same markup is scanned in the other engines.
  if (page.context().browser()?.browserType().name() === 'firefox') return
  const results = await new AxeBuilder({ page }).analyze()
  expect(results.violations.map((violation) => ({
    id: violation.id,
    targets: violation.nodes.map((node) => ({ target: node.target, summary: node.failureSummary })),
  }))).toEqual([])
}
