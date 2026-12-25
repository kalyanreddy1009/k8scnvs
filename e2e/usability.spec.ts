// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { openApp, replaceInEditor, settledViewport } from './helpers'

const EDITOR_INPUT = '.monaco-editor :is(.native-edit-context, textarea.inputarea)'

function configMap(name: string) {
  return `apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: ${name}\n  namespace: demo\ndata:\n  mode: test\n`
}

async function dropFiles(page: Page, files: [name: string, source: string][]) {
  await page.evaluate((entries) => {
    const dataTransfer = new DataTransfer()
    for (const [name, source] of entries) dataTransfer.items.add(new File([source], name))
    for (const type of ['dragover', 'drop']) {
      document.body.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }))
    }
  }, files)
}

test('files can be renamed and deleted from the editor bar', async ({ page }) => {
  await openApp(page)
  await page.getByRole('button', { name: 'Rename manifests/app.yaml' }).click()
  await page.getByRole('textbox', { name: 'File name' }).fill('manifests/shop.yaml')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('tab', { name: 'manifests/shop.yaml' })).toBeVisible()

  await expect(page.getByRole('button', { name: 'Delete manifests/shop.yaml' })).toBeDisabled()
  await dropFiles(page, [['one.yaml', configMap('one')], ['two.yaml', configMap('two')]])
  await expect(page.locator('.file-tabs [role="tab"]')).toHaveCount(2)
  const openFile = (await page.locator('.file-tabs [aria-selected="true"]').innerText()).trim()
  page.once('dialog', (dialog) => dialog.accept())
  await page.getByRole('button', { name: `Delete ${openFile}` }).click()
  await expect(page.locator('.file-tabs [role="tab"]')).toHaveCount(1)
  await expect(page.locator('.react-flow__node')).toHaveCount(1)
})

test('renaming a file back and forth keeps the newest text in the editor', async ({ page }) => {
  await openApp(page)
  async function rename(from: string, to: string) {
    await page.getByRole('button', { name: `Rename ${from}` }).click()
    await page.getByRole('textbox', { name: 'File name' }).fill(to)
    await page.keyboard.press('Enter')
    await expect(page.getByRole('tab', { name: to })).toBeVisible()
  }
  await rename('manifests/app.yaml', 'other.yaml')
  await page.locator(EDITOR_INPUT).focus()
  await page.keyboard.press('Control+Home')
  await page.keyboard.type('# newest ')
  await rename('other.yaml', 'manifests/app.yaml')
  await expect(page.locator('.monaco-editor .view-line').first()).toContainText('# newest # Storefront')
})

test('a place reached by hand is kept when the canvas changes size', async ({ page }) => {
  await openApp(page)
  await page.locator('.workspace .resource-row').first().click()
  await expect(page.locator('.inspector')).toBeVisible()
  const canvas = (await page.locator('.graph-canvas').boundingBox())!
  await page.mouse.move(canvas.x + 20, canvas.y + 20)
  await page.mouse.down()
  await page.mouse.move(canvas.x + 320, canvas.y + 120, { steps: 5 })
  await page.mouse.up()
  const viewport = page.locator('.graph-canvas .react-flow__viewport')
  const place = await viewport.evaluate((element) => (element as HTMLElement).style.transform)
  await page.locator('.diagnostics-toggle').click()
  await expect.poll(async () => (await page.locator('.graph-canvas').boundingBox())!.height).toBeLessThan(canvas.height)
  await page.waitForTimeout(400)
  expect(await viewport.evaluate((element) => (element as HTMLElement).style.transform)).toBe(place)
})

test('spaces typed in the editor are kept', async ({ page }) => {
  await openApp(page)
  await page.locator(EDITOR_INPUT).focus()
  await page.keyboard.press('Control+Home')
  await page.keyboard.type('# one two three ')
  await expect(page.locator('.monaco-editor .view-line').first()).toContainText('# one two three')
  await expect(page.locator('.suggest-widget.visible')).toHaveCount(0)
})

test('Enter starts a new line while a manifest is typed by hand', async ({ page }) => {
  await openApp(page)
  await page.locator(EDITOR_INPUT).focus()
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Delete')
  await page.keyboard.type('apiVersion: apps/v1\nkind: Deployment\nspec:\nselector:\n', { delay: 40 })
  await page.keyboard.type('m')
  const widget = page.locator('.suggest-widget.visible')
  await expect(widget).toContainText('matchLabels')
  await page.keyboard.type('atchLabels:', { delay: 40 })
  await expect(widget).toHaveCount(0)
  await page.keyboard.type('\napp: web', { delay: 40 })
  const text = page.locator('.monaco-editor .view-lines').first()
  await expect(text).toContainText('app: web')
  await expect(text).not.toContainText('matchExpressions')
  await expect(page.locator('.monaco-editor .view-line').filter({ hasText: 'matchLabels' })).not.toContainText('app')
})

test('dropped files replace the project and the import can be undone', async ({ page }) => {
  await openApp(page)
  await page.locator(EDITOR_INPUT).focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.type('\n# my own edit')
  await expect.poll(() => page.evaluate(async () => {
    const { useWorkspaceStore } = await import('/src/store/workspace.ts')
    const { source, dirty } = useWorkspaceStore.getState()
    return source.includes('my own edit') && !dirty
  })).toBe(true)
  await dropFiles(page, [['settings.yaml', configMap('settings')]])
  await expect(page.locator('.react-flow__node')).toHaveCount(1)

  await page.getByRole('button', { name: 'Undo import' }).click()
  await expect(page.locator('.react-flow__node')).toHaveCount(6)
  await expect(page.getByRole('tab', { name: 'manifests/app.yaml' })).toBeVisible()
})

test('undoing an import puts cards back where they were placed by hand', async ({ page }) => {
  await openApp(page)
  // Undo is only offered for work of your own, so the example needs an edit.
  await page.locator(EDITOR_INPUT).focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.type('\n# my own edit')
  const places = () => page.locator('.react-flow__node').evaluateAll((cards) => Object.fromEntries(
    cards.map((card) => [card.getAttribute('data-id'), (card as HTMLElement).style.transform]),
  ))
  await settledViewport(page)
  const automatic = await places()
  const card = await page.locator('.react-flow__node').first().boundingBox()
  await page.mouse.move(card!.x + 40, card!.y + 15)
  await page.mouse.down()
  await page.mouse.move(card!.x + 120, card!.y + 55, { steps: 6 })
  await page.mouse.up()
  const placedByHand = await places()
  expect(placedByHand).not.toEqual(automatic)
  const source = await page.evaluate(async () => {
    const { useWorkspaceStore } = await import('/src/store/workspace.ts')
    return useWorkspaceStore.getState().source
  })

  await dropFiles(page, [['newer.yaml', `${source}\n---\n${configMap('settings')}`]])
  await expect(page.locator('.react-flow__node')).toHaveCount(7)
  await page.getByRole('button', { name: 'Undo import' }).click()
  await expect(page.locator('.react-flow__node')).toHaveCount(6)

  await expect.poll(places).toEqual(placedByHand)
})

test('the keyboard can reach the editor directly and leave it again', async ({ page }) => {
  await openApp(page)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.getByRole('button', { name: 'Skip to YAML editor' }).focus()
  await page.keyboard.press('Enter')
  await expect(page.locator(EDITOR_INPUT)).toBeFocused()
  await page.keyboard.press('Control+m')
  await page.keyboard.press('Tab')
  await expect(page.locator(EDITOR_INPUT)).not.toBeFocused()
})

test('the export menu closes with Escape and with a click elsewhere', async ({ page }) => {
  await openApp(page)
  const menu = page.locator('.export-menu')
  const trigger = menu.locator('summary')
  await trigger.click()
  await expect(menu).toHaveAttribute('open', '')
  await page.keyboard.press('Escape')
  await expect(menu).not.toHaveAttribute('open')
  await expect(trigger).toBeFocused()
  await trigger.click()
  await page.locator('.graph-heading h1').click()
  await expect(menu).not.toHaveAttribute('open')
})

test('many files keep readable tabs and a searched resource comes into view', async ({ page }) => {
  await openApp(page)
  await dropFiles(page, Array.from({ length: 30 }, (_, index) => [`item-${index}.yaml`, configMap(`item-${index}`)]))
  await expect(page.locator('.file-tabs [role="tab"]')).toHaveCount(30)
  await page.locator('.workspace').getByLabel('Search resources').fill('item-27')
  await page.locator('.workspace .resource-row').first().click()

  const tab = page.getByRole('tab', { name: 'item-27.yaml' })
  // WebKit scrolls in whole pixels, which can leave a fraction of one outside.
  await expect(tab).toBeInViewport({ ratio: 0.99 })
  expect((await tab.boundingBox())!.width).toBeGreaterThan(80)
  const node = page.locator('.react-flow__node.selected')
  await expect(node).toBeInViewport({ ratio: 0.99 })
  await expect.poll(async () => (await node.boundingBox())!.width).toBeGreaterThan(130)
})

test('choosing a resource on a phone closes the explorer and shows its details', async ({ page }) => {
  await openApp(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'Open project explorer' }).click()
  const explorer = page.getByRole('dialog', { name: 'Project and resource explorer' })
  await explorer.locator('.resource-row').first().click()
  await expect(explorer).toHaveCount(0)
  await expect(page.locator('.inspector h2')).toBeInViewport()
})

test('closing the projects dialog returns focus to the button that opened it', async ({ page }) => {
  await openApp(page)
  const trigger = page.locator('.project-button')
  await trigger.click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toBeHidden()
  await expect(trigger).toBeFocused()
})

/** Clicks a button and returns every height at which `selector` sits in the next 2.5 seconds. A click is lost when its target moves. */
async function valuesAfterClick(page: Page, button: string, selector: string) {
  return page.evaluate(async ({ button, selector }) => {
    [...document.querySelectorAll('button')].find((candidate) => candidate.textContent === button)!.click()
    const seen = new Set<number>()
    const end = performance.now() + 2500
    while (performance.now() < end) {
      await new Promise((resolve) => requestAnimationFrame(resolve))
      seen.add(Math.round(document.querySelector(selector)!.getBoundingClientRect().top))
    }
    return { values: [...seen], noticeShown: document.querySelector('.change-summary') !== null }
  }, { button, selector })
}

for (const width of [375, 1280]) {
  test(`${width}px: lesson tabs stay still when a lesson starts and resumes`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await openApp(page)
    const openLesson = async () => {
      await page.getByRole('button', { name: 'Learning Lab', exact: true }).click()
      await page.getByRole('button', { name: /Multi-cluster concepts/ }).click()
    }
    await openLesson()
    const started = await valuesAfterClick(page, 'Start lesson', '#lesson-tab-diagram')
    expect(started.noticeShown).toBe(true)
    expect(started.values).toHaveLength(1)

    await page.getByRole('button', { name: 'Mark part complete' }).click()
    await page.evaluate(async () => {
      const { useWorkspaceStore } = await import('/src/store/workspace.ts')
      const { activateVariant, variants } = useWorkspaceStore.getState()
      activateVariant(variants[0]!.id)
    })
    await page.getByRole('button', { name: 'Architecture Studio', exact: true }).click()
    await expect(page.locator('.react-flow__node')).toHaveCount(6)
    await openLesson()
    // Let the notice about returning to the project settle first.
    await page.waitForTimeout(800)
    expect((await valuesAfterClick(page, 'Resume lesson', '#lesson-tab-diagram')).values).toHaveLength(1)
  })
}

test('editing a project with a Secret does not make the phone top bar jump', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 850 })
  await openApp(page)
  await page.getByLabel('Choose a YAML manifest to import').setInputFiles({
    name: 'secret.yaml', mimeType: 'application/yaml',
    buffer: Buffer.from('apiVersion: v1\nkind: Secret\nmetadata:\n  name: demo\nstringData:\n  key: fake\n'),
  })
  await expect(page.locator('.persistence-status')).toHaveText('Not saved')
  await page.waitForTimeout(1000)
  await page.locator('.monaco-editor .view-line').first().click()
  const heights = page.evaluate(async () => {
    const seen = new Set<number>()
    const end = performance.now() + 2500
    while (performance.now() < end) {
      await new Promise((resolve) => requestAnimationFrame(resolve))
      seen.add(Math.round(document.querySelector('.topbar')!.getBoundingClientRect().height))
    }
    return [...seen]
  })
  await page.keyboard.type('# ')
  expect(await heights).toHaveLength(1)
})

for (const { name, control } of [
  { name: 'Helm Explorer', control: '.render-tabs' },
  { name: 'Cluster Explorer', control: '.cluster-connection' },
]) {
  test(`${name} controls stay still once they can be clicked`, async ({ page }) => {
    await openApp(page)
    const tops = await page.evaluate(async ({ name, control }) => {
      document.querySelector<HTMLButtonElement>(`.navigation-rail [aria-label="${name}"]`)!.click()
      const seen = new Set<number>()
      const end = performance.now() + 2500
      while (performance.now() < end) {
        await new Promise((resolve) => requestAnimationFrame(resolve))
        const element = document.querySelector(control)
        if (element && getComputedStyle(element).visibility === 'visible') seen.add(Math.round(element.getBoundingClientRect().top))
      }
      return [...seen]
    }, { name, control })
    expect(tops).toHaveLength(1)
  })
}

test('editing YAML in the Simulation Lab does not move its controls', async ({ page }) => {
  await openApp(page)
  await page.getByRole('button', { name: 'Simulation Lab', exact: true }).click()
  await page.getByRole('button', { name: 'Edit current YAML' }).click()
  await expect(page.locator('.monaco-editor .view-line').first()).toBeVisible()
  const top = () => page.locator('.simulation-controls').evaluate((element) => Math.round(element.getBoundingClientRect().top))
  await page.waitForTimeout(500)
  const before = await top()
  await replaceInEditor(page, 'replicas: 3', 'replicas: 5')
  await expect(page.locator('.change-summary')).toContainText('scaled from 3 to 5')
  expect(await top()).toBe(before)
})

test('375px: a change fits in the status bar and never pushes the page sideways', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await openApp(page)
  await replaceInEditor(page, 'replicas: 3', 'replicas: 2')
  const review = page.getByText(/^Review changes \(\d+\)$/)
  await expect(review).toBeVisible()
  const missing = await review.evaluate((element) => {
    const text = document.createRange()
    text.selectNodeContents(element)
    const { paddingRight } = getComputedStyle(element)
    return text.getBoundingClientRect().right - (element.getBoundingClientRect().right - parseFloat(paddingRight))
  })
  expect(missing).toBeLessThanOrEqual(0.01)
  await expect(page.getByRole('button', { name: 'Dismiss what changed' })).toBeInViewport({ ratio: 1 })

  await review.click()
  const list = page.locator('.change-status ul')
  await expect(list).toBeInViewport({ ratio: 1 })
})

test('the diagram says it is reading, not that it is empty, until the YAML has been analysed', async ({ page }) => {
  await openApp(page)
  await page.evaluate(async () => {
    const { useWorkspaceStore } = await import('/src/store/workspace.ts')
    useWorkspaceStore.setState({ currentAnalysis: null, lastValidAnalysis: null })
  })
  await expect(page.locator('.graph-state')).toHaveText('Reading your YAML…')
  await expect(page.getByText('No resources to display')).toHaveCount(0)

  await page.evaluate(async () => {
    const { useWorkspaceStore } = await import('/src/store/workspace.ts')
    useWorkspaceStore.getState().analyzeNow()
  })
  await expect(page.locator('.react-flow__node')).toHaveCount(6)
  await expect(page.locator('.graph-state')).toHaveCount(0)
})
