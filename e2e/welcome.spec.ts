// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { analyzeAccessibility } from './helpers'

const studio = (page: Page) => page.locator('.react-flow__node').first()
const story = (page: Page) => page.locator('.story')

/** Scrolls until a passage is at the place on screen where it is read. */
async function readPassage(page: Page, heading: string) {
  await page.getByRole('heading', { name: heading }).evaluate((element) => {
    const beat = element.closest('.beat')!
    const copy = beat.querySelector('.beat-copy')!.getBoundingClientRect()
    const line = Number(getComputedStyle(beat).getPropertyValue('--reading-line'))
    window.scrollTo({ top: window.scrollY + copy.top + copy.height / 2 - line * window.innerHeight, behavior: 'instant' })
  })
}

test.describe('a first visit', () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  test('opens on the welcome page once, and in the Studio from then on', async ({ page }) => {
    await page.goto('/')
    await expect(page).toHaveURL(/\/welcome\/$/)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('See what your YAML builds.')

    await page.getByRole('main').getByRole('link', { name: 'Open Studio' }).first().click()
    await expect(studio(page)).toBeVisible()
    await page.goto('/')
    await expect(studio(page)).toBeVisible()
    await expect(page).toHaveURL(/:\d+\/$/)
  })

  test('goes straight to the Studio when the browser blocks storage', async ({ page }) => {
    await page.addInitScript(() => {
      Storage.prototype.setItem = () => { throw new DOMException('blocked', 'QuotaExceededError') }
    })
    await page.goto('/')
    await expect(studio(page)).toBeVisible()
  })
})

test('someone with saved work goes straight to it, even without the note that they were welcomed', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('Saved locally')).toBeVisible()
  await page.evaluate(() => localStorage.clear())
  // The test setup writes the note only once, before the first page.
  await page.goto('/')
  await expect(studio(page)).toBeVisible()
  await expect(page).toHaveURL(/:\d+\/$/)
  expect(await page.evaluate(() => localStorage.getItem('k8scnvs-welcomed'))).toBeNull()
})

for (const { name, viewport } of [
  { name: 'desktop', viewport: { width: 1280, height: 800 } },
  { name: 'phone', viewport: { width: 390, height: 844 } },
]) {
  test(`the story plays as the page scrolls on a ${name}`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.setViewportSize(viewport)
    await page.goto('/welcome/')
    await expect(story(page)).toHaveClass(/is-playing/)
    const picture = () => page.locator('.story canvas').evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL('image/jpeg', 0.3))
    const first = await picture()

    await readPassage(page, 'The break shows up before you deploy.')
    await expect.poll(picture).not.toBe(first)
    await expect(page.locator('.beat-copy', { hasText: 'app: missing' })).toHaveCSS('opacity', '1')
    await expect(page.locator('.beat-copy', { hasText: 'See what your YAML builds.' })).toHaveCSS('opacity', '0')

    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
    expect(errors).toEqual([])
  })

  test(`the welcome page passes axe on a ${name}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await page.goto('/welcome/')
    await expect(story(page)).toHaveClass(/is-playing/)
    await analyzeAccessibility(page)
  })
}

test('keeps playing when the window changes to the other layout', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/welcome/')
  await expect(story(page)).toHaveClass(/is-playing/)
  const tall = page.waitForResponse('**/story-tall.bin')
  await page.setViewportSize({ width: 390, height: 844 })
  await tall
  await expect(story(page)).toHaveClass(/is-playing/)
  await expect(page.locator('.story-stage')).toBeVisible()
})

test('shows still pictures for reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/welcome/')
  await expect(page.locator('.story-stage')).toBeHidden()
  await expect(page.locator('.beat-still')).toHaveCount(6)
  await expect(page.locator('.beat-still').first()).toBeVisible()
  await analyzeAccessibility(page)
})

test('shows still pictures when the moving ones cannot load', async ({ page }) => {
  await page.route('**/story-*.bin', (route) => route.abort())
  await page.goto('/welcome/')
  await expect(page.locator('.story-stage')).toBeHidden()
  await expect(page.locator('.beat-still').first()).toBeVisible()

  // Turning reduced motion on and off again must not bring the hidden stage back to life.
  await page.unroute('**/story-*.bin')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await expect(page.locator('.beat-still').first()).toBeVisible()
  await expect(page.locator('.beat-copy').first()).toHaveCSS('opacity', '1')
})

test('keeps the words readable when they are taller than the screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 256 })
  await page.goto('/welcome/')
  await expect(story(page)).toHaveClass(/is-playing/)
  await page.getByRole('main').getByRole('link', { name: 'Open Studio' }).first().evaluate((link) => link.scrollIntoView({ block: 'end', behavior: 'instant' }))
  await expect(page.locator('.beat-copy').first()).toHaveCSS('opacity', '1')
})

test.describe('without JavaScript', () => {
  // Firefox cannot be given stored data while JavaScript is off, and this page needs none.
  test.use({ javaScriptEnabled: false, storageState: { cookies: [], origins: [] } })

  test('shows the whole page', async ({ page }) => {
    await page.goto('/welcome/')
    await expect(page.locator('.beat-still').first()).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Fix the line. Watch it connect.' })).toBeVisible()
  })
})

test('is reachable from the app', async ({ page }) => {
  await page.goto('/')
  await expect(studio(page)).toBeVisible()
  await page.getByRole('button', { name: /About k8scnvs/ }).click()
  await expect(page.getByRole('link', { name: 'Welcome page' })).toHaveAttribute('href', '/welcome/')
})
