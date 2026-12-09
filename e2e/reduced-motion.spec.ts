// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { analyzeAccessibility, openApp } from './helpers'

const MAX_REDUCED_CSS_MOTION_MS = 0.02

async function viewportTransform(page: Page) {
  return page.locator('.react-flow__viewport').evaluate((element) => getComputedStyle(element).transform)
}

async function zoomAwayFromFit(page: Page) {
  const before = await viewportTransform(page)
  const pane = await page.locator('.react-flow__pane').boundingBox()
  if (!pane) throw new Error('Graph pane has no bounds.')
  await page.mouse.move(pane.x + pane.width / 2, pane.y + pane.height / 2)
  await page.mouse.wheel(0, -240)
  await expect.poll(() => viewportTransform(page)).not.toBe(before)
}

async function expectInstantFit(page: Page, label: string, trigger: () => Promise<void>) {
  const before = await viewportTransform(page)
  const recorder = await page.evaluateHandle(() => {
    const element = document.querySelector<HTMLElement>('.react-flow__viewport')
    if (!element) throw new Error('Graph viewport is missing.')
    const startedAt = performance.now()
    const samples = [{ elapsed: 0, transform: getComputedStyle(element).transform }]
    let running = true
    let frame = 0
    const sample = () => {
      if (!running) return
      const transform = getComputedStyle(element).transform
      if (transform !== samples[samples.length - 1].transform) {
        samples.push({ elapsed: performance.now() - startedAt, transform })
      }
      frame = requestAnimationFrame(sample)
    }
    frame = requestAnimationFrame(sample)
    return {
      stop: () => {
        running = false
        cancelAnimationFrame(frame)
        const transform = getComputedStyle(element).transform
        if (transform !== samples[samples.length - 1].transform) {
          samples.push({ elapsed: performance.now() - startedAt, transform })
        }
        return samples
      },
    }
  })

  await trigger()
  await expect.poll(() => viewportTransform(page)).not.toBe(before)
  // Keep sampling beyond the ordinary 150 ms fit transition.
  await page.waitForTimeout(250)
  const samples = await recorder.evaluate((value) => value.stop())
  await recorder.dispose()

  expect(samples, `${label} should change viewport once, without interpolated frames`).toHaveLength(2)
  expect(samples[1].transform).not.toBe(samples[0].transform)
}

async function expectGlobalCssMotionNearZero(page: Page) {
  const offenders = await page.evaluate((maximumMs) => {
    const milliseconds = (value: string) => {
      const duration = Number.parseFloat(value)
      return value.trim().endsWith('ms') ? duration : duration * 1000
    }
    const results: Array<{ element: string; property: string; duration: number }> = []
    for (const element of Array.from(document.querySelectorAll('*'))) {
      const name = element.id
        ? `#${element.id}`
        : element.classList.length > 0
          ? `.${Array.from(element.classList).join('.')}`
          : element.tagName.toLowerCase()
      for (const pseudo of [null, '::before', '::after']) {
        const style = getComputedStyle(element, pseudo)
        for (const [property, value] of [
          ['transition-duration', style.transitionDuration],
          ['animation-duration', style.animationDuration],
        ] as const) {
          for (const item of value.split(',')) {
            const duration = milliseconds(item)
            if (duration > maximumMs) {
              results.push({ element: `${name}${pseudo ?? ''}`, property, duration })
            }
          }
        }
      }
    }
    return results.slice(0, 20)
  }, MAX_REDUCED_CSS_MOTION_MS)
  expect(offenders).toEqual([])
}

async function expectActualCssTransitionNearZero(page: Page) {
  const durations = await page.getByRole('button', { name: 'Fit view', exact: true }).evaluate((button) => {
    const element = button as HTMLElement
    const originalOpacity = element.style.opacity
    element.style.opacity = '0.99'
    const animations = element.getAnimations()
    const durations = animations.map((animation) => animation.effect?.getTiming().duration ?? 0)
    for (const animation of animations) animation.cancel()
    element.style.opacity = originalOpacity
    return durations
  })
  expect(durations.length).toBeGreaterThan(0)
  for (const duration of durations) {
    expect(Number(duration)).toBeLessThanOrEqual(MAX_REDUCED_CSS_MOTION_MS)
  }
}

async function expectNoDocumentOverflow(page: Page) {
  const dimensions = await page.evaluate(() => ({
    viewport: window.innerWidth,
    content: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
  }))
  expect(dimensions.content).toBeLessThanOrEqual(dimensions.viewport)
}

for (const width of [375, 1280] as const) {
  for (const theme of ['dark', 'light'] as const) {
    test(`${width}px ${theme}: reduced motion disables graph and CSS animation`, async ({ page }) => {
      const height = width === 375 ? 740 : 800
      await page.setViewportSize({ width, height })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await openApp(page, theme)

      await expect.poll(() => page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true)
      await expectGlobalCssMotionNearZero(page)
      await expectActualCssTransitionNearZero(page)
      await expectNoDocumentOverflow(page)

      await zoomAwayFromFit(page)
      await expectInstantFit(page, 'Explicit fit', () =>
        page.getByRole('button', { name: 'Fit view', exact: true }).click(),
      )

      await zoomAwayFromFit(page)
      await expectInstantFit(page, 'Automatic layout fit', async () => {
        await page.getByRole('button', { name: 'Auto layout', exact: true }).click()
        await expect(page.locator('.graph-state')).toHaveCount(0)
      })

      await expectInstantFit(page, 'Resize fit', () =>
        page.setViewportSize({ width, height: height + 120 }),
      )
      await expectNoDocumentOverflow(page)
      await analyzeAccessibility(page)
    })
  }
}
