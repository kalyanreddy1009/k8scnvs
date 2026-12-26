// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { analyzeAccessibility } from './helpers'

const studio = (page: Page) => page.locator('.react-flow__node').first()
const film = (page: Page) => page.locator('.film')
const stage = (page: Page) => page.locator('.film-stage')

const words = (page: Page, heading: string) => page.getByRole('heading', { name: heading, exact: true })

/** Scrolls to a place in the scene of a heading: 0 is where it has just arrived, 1 is where it starts to leave. */
async function read(page: Page, heading: string, place = 0.5) {
  await words(page, heading).evaluate((element, share) => {
    const scene = element.closest<HTMLElement>('.scene')!
    if (!scene.closest('.is-flowing')) {
      scene.scrollIntoView({ block: 'center', behavior: 'instant' })
      return
    }
    const screens = (name: string) => Number(getComputedStyle(scene).getPropertyValue(name)) / 100 * window.innerHeight
    window.scrollTo({ top: scene.getBoundingClientRect().top + window.scrollY + screens('--in') + share * screens('--hold'), behavior: 'instant' })
  }, place)
}

/** The words have arrived: they are fully visible, in the place the page gives them. */
async function arrived(page: Page, heading: string) {
  await expect(words(page, heading)).toHaveCSS('opacity', '1')
  await expect(words(page, heading)).toHaveCSS('transform', 'none')
  await expect(words(page, heading)).toBeInViewport({ ratio: 1 })
}

/**
 * Waits until the film plays. It is made of AVIF pictures, which Playwright's WebKit for Windows cannot read
 * (Safari can from 16.4 on). The page shows its still pictures there, so a test of the film has nothing to test.
 */
async function filmPlays(page: Page) {
  const still = '/welcome/still/journey-000-tall-1080.avif'
  // A missing file must fail here, and not look like a browser that cannot read it.
  expect((await page.request.get(still)).ok()).toBe(true)
  const readsAvif = page.context().browser()?.browserType().name() !== 'webkit' || await page.evaluate((file) => {
    const picture = new Image()
    picture.src = file
    return picture.decode().then(() => true, () => false)
  }, still)
  test.skip(!readsAvif, 'This browser cannot read AVIF pictures, so the page shows still pictures instead of the film.')
  await expect(film(page)).toHaveClass(/is-playing/)
}

/** Everything the film needs, so a test can hold it back. */
const FILM_FILES = '**/welcome/*.bin'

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
  test(`the film plays as the page scrolls on a ${name}`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.setViewportSize(viewport)
    await page.goto('/welcome/')
    await filmPlays(page)
    await expect(film(page)).toHaveAttribute('data-moment', 'journey:0')

    await read(page, 'The break shows up before you deploy.')
    await expect(film(page)).toHaveAttribute('data-moment', /^journey:[1-9]\d*$/)
    await arrived(page, 'The break shows up before you deploy.')
    await expect(words(page, 'See what your YAML builds.')).toHaveCSS('opacity', '0')

    // A chapter further down brings its own shot, and its screenshot follows it.
    await read(page, 'Open a chart and see what’s inside.')
    await expect(film(page)).toHaveAttribute('data-moment', /^helm:\d+$/)
    await read(page, 'Helm and Kustomize')
    await expect.poll(() => stage(page).evaluate((element) => Number(element.style.getPropertyValue('--dimness')))).toBeGreaterThan(0.5)

    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
    expect(errors).toEqual([])
  })

  test(`the scenes take turns in place on a ${name}, and come from different sides`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await page.goto('/welcome/')
    await filmPlays(page)
    const heading = 'Test the change, not the cluster.'
    const placeOf = async () => (await words(page, heading).boundingBox())!

    // While the page scrolls through a scene, what is being read does not move.
    await read(page, heading, 0.1)
    await arrived(page, heading)
    const early = await placeOf()
    await read(page, heading, 0.95)
    await page.waitForTimeout(700)
    expect(await placeOf()).toEqual(early)

    // A page that stops between two scenes goes on to the next one by itself.
    await read(page, heading, 2.2)
    await arrived(page, 'Your whole system on one screen.')

    // The app is built from panels on their way in, and is one picture once they have joined.
    const app = page.locator('.screen .glass').first()
    const panels = app.locator('.tile')
    await read(page, 'Studio')
    await expect.poll(() => panels.evaluateAll((all) => new Set(all.map((panel) => panel.style.transform)).size), { intervals: [50] }).toBeGreaterThan(3)
    await expect(app).toHaveClass(/is-built/)
    await expect(app.getByRole('img')).toHaveCSS('opacity', '1')
    await expect(panels.first()).toHaveCSS('opacity', '0')
  })

  test(`links and the keyboard lead to scenes that have arrived on a ${name}`, async ({ page, browserName }) => {
    await page.setViewportSize(viewport)
    await page.goto('/welcome/#privacy')
    await filmPlays(page)
    await expect(film(page)).toHaveClass(/is-flowing/)
    await arrived(page, 'Your files stay with you.')

    await page.goto('/welcome/')
    await filmPlays(page)
    await page.getByRole('link', { name: 'Run it yourself' }).click()
    await arrived(page, 'One command to run it anywhere.')

    await page.getByRole('link', { name: 'Skip the animated story' }).focus()
    await page.keyboard.press('Enter')
    await arrived(page, 'Studio')

    // WebKit moves through links with Option and Tab, as Safari does.
    await read(page, 'Good to know')
    await page.locator('summary').last().focus()
    await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab')
    await expect(page.getByRole('main').getByRole('link', { name: 'Open Studio' }).last()).toBeFocused()
    await arrived(page, 'Open a file and look.')
  })

  test(`the welcome page passes axe on a ${name}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await page.goto('/welcome/')
    await filmPlays(page)
    await analyzeAccessibility(page)
  })
}

test('a reader who has read a scene goes on, or back, with one turn of the wheel', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/welcome/')
  await filmPlays(page)
  await expect(film(page)).toHaveClass(/is-flowing/)
  await page.mouse.move(640, 400)
  const place = () => page.evaluate(() => window.scrollY)
  /** Once the scene has been there for a moment, the page moves up to its edge, unseen, and stays there. */
  const readsIt = async (heading: string) => {
    await arrived(page, heading)
    await expect.poll(async () => {
      const before = await place()
      await page.waitForTimeout(900)
      return await place() === before
    }).toBe(true)
  }
  await page.mouse.wheel(0, 100)
  await readsIt('One file in. Every resource in its place.')
  await page.mouse.wheel(0, 100)
  await readsIt('The break shows up before you deploy.')
  await page.mouse.wheel(0, -100)
  await arrived(page, 'One file in. Every resource in its place.')
})

test('keeps playing when the window changes to the other layout', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/welcome/')
  await filmPlays(page)
  const tall = page.waitForResponse('**/journey-tall.bin')
  await page.setViewportSize({ width: 390, height: 844 })
  await tall
  await expect(film(page)).toHaveClass(/is-playing/)
  await expect(stage(page)).toBeVisible()
})

test('loads only the shots that are close', async ({ page }) => {
  const shots = new Set<string>()
  page.on('request', (request) => {
    const shot = /welcome\/(\w+)-[\w-]+\.bin$/.exec(request.url())?.[1]
    if (shot) shots.add(shot)
  })
  await page.goto('/welcome/')
  await filmPlays(page)
  expect([...shots]).toEqual(['journey'])

  await read(page, 'Learn it one step at a time.')
  await expect.poll(() => [...shots]).toContain('learn')
  expect([...shots]).not.toContain('plate')
})

test('shows still pictures for reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/welcome/')
  await expect(stage(page)).toBeHidden()
  await expect(page.locator('.film-pause')).toBeHidden()
  await expect(page.locator('.beat-still')).toHaveCount(10)
  await expect(page.locator('.beat-still').first()).toBeVisible()
  await analyzeAccessibility(page)
})

for (const readsAvif of [true, false]) {
  test(`every still picture can be read ${readsAvif ? 'in this browser' : 'in a browser without AVIF'}`, async ({ page, browserName }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    // A browser passes over a source of a type it does not know, which is what one without AVIF does.
    if (!readsAvif) {
      await page.route('**/welcome/', async (route) => {
        const response = await route.fetch()
        await route.fulfill({ response, body: (await response.text()).replaceAll('type="image/avif"', 'type="image/unknown"') })
      })
    }
    await page.goto('/welcome/')
    const pictures = await page.locator('.beat-still, .film-poster img').evaluateAll((images) => Promise.all((images as HTMLImageElement[]).map(async (image) => {
      image.loading = 'eager'
      await image.decode()
      return image.currentSrc
    })))
    // The poster and the ten stills.
    expect(pictures).toHaveLength(11)
    for (const file of pictures) {
      if (!readsAvif) expect(file).toMatch(/\.webp$/)
      else if (browserName !== 'webkit') expect(file).toMatch(/\.avif$/)
    }
  })
}

test('shows still pictures when the moving ones cannot load', async ({ page }) => {
  await page.route(FILM_FILES, (route) => route.abort())
  await page.goto('/welcome/')
  await expect(stage(page)).toBeHidden()
  await expect(page.locator('.beat-still').first()).toBeVisible()

  // Turning reduced motion on and off again must not bring the hidden stage back to life.
  await page.unroute(FILM_FILES)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await expect(page.locator('.beat-still').first()).toBeVisible()
  await expect(words(page, 'See what your YAML builds.')).toHaveCSS('opacity', '1')
})

test('leaves out a chapter that cannot load and plays the rest', async ({ page }) => {
  await page.route('**/welcome/simulate-*.bin', (route) => route.abort())
  await page.goto('/welcome/')
  await filmPlays(page)
  await read(page, 'See a failure before it happens.')
  await arrived(page, 'See a failure before it happens.')
  await read(page, 'Learn it one step at a time.')
  await expect(film(page)).toHaveAttribute('data-moment', /^learn:\d+$/)
  await expect(stage(page)).toBeVisible()
})

test('keeps the words readable when they are taller than the screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 256 })
  await page.goto('/welcome/')
  await filmPlays(page)
  await page.getByRole('main').getByRole('link', { name: 'Open Studio' }).first().evaluate((link) => link.scrollIntoView({ block: 'end', behavior: 'instant' }))
  // The page is an ordinary one then, so nothing is cut off and nothing fades.
  await expect(film(page)).not.toHaveClass(/is-flowing/)
  await expect(words(page, 'See what your YAML builds.')).toHaveCSS('opacity', '1')
})

test('an answer that needs more room than the screen turns the page into an ordinary one', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/welcome/')
  await filmPlays(page)
  await expect(film(page)).toHaveClass(/is-flowing/)
  await read(page, 'Good to know')
  await arrived(page, 'Good to know')
  await page.setViewportSize({ width: 390, height: 560 })
  await arrived(page, 'Good to know')
  await expect(film(page)).toHaveClass(/is-flowing/)
  await page.getByText('What can I open?').click()
  await expect(film(page)).not.toHaveClass(/is-flowing/)
  await expect(page.getByText('whole folders and ZIP archives')).toBeInViewport()
})

test('the drifting mist can be paused, and the page still scrolls', async ({ page }) => {
  // Headless Chromium has no graphics card, so the page would take its 2D projector. Ask for WebGL2 anyway,
  // and count the draws the graphics path makes.
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (kind: string, options?: unknown) {
      const settings = kind === 'webgl2' && typeof options === 'object' && options !== null ? { ...options } : options
      if (kind === 'webgl2' && settings) delete (settings as { failIfMajorPerformanceCaveat?: boolean }).failIfMajorPerformanceCaveat
      return (getContext as (kind: string, options?: unknown) => unknown).call(this, kind, settings)
    } as typeof getContext
    const counter = window as unknown as { drawCalls: number }
    counter.drawCalls = 0
    if (typeof WebGL2RenderingContext !== 'undefined') {
      const drawArrays = WebGL2RenderingContext.prototype.drawArrays
      WebGL2RenderingContext.prototype.drawArrays = function (...args: Parameters<typeof drawArrays>) {
        counter.drawCalls += 1
        return drawArrays.apply(this, args)
      }
    }
  })
  const drawCalls = () => page.evaluate(() => (window as unknown as { drawCalls: number }).drawCalls)
  /** Moving mist draws many times in this window, even on a slow computer. */
  const drawsInAWhile = async () => {
    const before = await drawCalls()
    await page.waitForTimeout(900)
    return await drawCalls() - before
  }

  await page.goto('/welcome/')
  await filmPlays(page)
  const hasWebGL2 = await page.evaluate(() => document.createElement('canvas').getContext('webgl2') !== null)
  test.skip(!hasWebGL2, 'This browser has no WebGL2 context even without the graphics card check, so the mist cannot move.')

  const pause = page.getByRole('button', { name: 'Pause background motion' })
  await expect(pause).toBeVisible()
  // The page is at rest on its first moment, and the mist still moves.
  await expect.poll(drawsInAWhile).toBeGreaterThan(2)

  await pause.click()
  await expect(pause).toHaveAttribute('aria-pressed', 'true')
  // The opening may finish, and each picture that still arrives is drawn once. Then nothing moves.
  // The mist also rests by itself after 20 seconds without a touch, so this must not wait that long.
  await expect.poll(drawsInAWhile, { timeout: 12_000 }).toBe(0)

  await read(page, 'Fix the line. Watch it connect.')
  await expect(film(page)).toHaveAttribute('data-moment', /^journey:[1-9]\d*$/)
})

test('the pause button is the first focusable control in the main content', async ({ page }) => {
  await page.goto('/welcome/')
  await filmPlays(page)
  const firstFocusable = page.getByRole('main').locator('a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])').first()
  await expect(firstFocusable).toHaveClass(/film-pause/)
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
