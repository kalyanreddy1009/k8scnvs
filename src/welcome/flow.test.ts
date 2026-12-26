// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { beatsOf, coveredShare, Flow, progressOf } from './flow'
import { positionAt } from './timeline'

const WIDTH = 1200
const SCREEN = 1000
/** Scene lengths in shares of the screen, and where each scene starts. The page itself scrolls 1:1. */
const LENGTHS = { '--in': 50, '--hold': 40, '--out': 30 }

let tops: number[]
let heights: number[]
/** The height the content is centred on. */
let screen: number
let root: HTMLElement

/** jsdom does not lay out the page, so the boxes that the flow asks for are given here. */
function box(element: Element, top: () => number, height: number): void {
  Object.defineProperty(element, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({ top: top() - window.scrollY, bottom: top() - window.scrollY + height, height }),
  })
}

function buildPage(): void {
  root = document.createElement('main')
  root.innerHTML = `
    <div class="scene" data-shot="journey" data-time="0"><div class="scene-stage"><div class="copy">
      <h1 data-from="left">One</h1><p data-from="right">Two</p></div></div></div>
    <div class="scene pane" data-shot="journey" data-time="1"><figure class="scene-stage"><div class="glass" data-from="here">
      <div class="window"><img data-tiles="helm" src="/app.webp" alt="The app"></div></div></figure></div>
    <div class="scene" data-shot="helm" data-time="0 1"><div class="scene-stage"><div class="copy">
      <a data-from="below" href="#x">Open</a></div></div></div>`
  document.body.append(root)
  tops = [0, 1000, 2000]
  heights = [300, 600, 300]
  screen = SCREEN
  root.querySelectorAll<HTMLElement>('.scene').forEach((scene, index) => {
    for (const [name, value] of Object.entries(LENGTHS)) scene.style.setProperty(name, String(value))
    box(scene, () => tops[index]!, 1200)
    const content = scene.querySelector('.scene-stage')!.firstElementChild!
    Object.defineProperty(content, 'offsetTop', { configurable: true, get: () => (screen - heights[index]!) / 2 })
    Object.defineProperty(content, 'offsetHeight', { configurable: true, get: () => heights[index]! })
  })
}

const scenes = () => [...root.querySelectorAll<HTMLElement>('.scene')]
const heading = () => root.querySelector<HTMLElement>('h1')!
const tiles = () => [...root.querySelectorAll<HTMLElement>('.tile')]
const shown = () => scenes().map((scene) => scene.classList.contains('is-shown'))

/** Goes to a place in the page, and lets the scenes catch up at once. */
function go(flow: Flow, place: number): number {
  window.scrollY = place
  return flow.show(place, place)
}

beforeEach(() => {
  buildPage()
  vi.spyOn(window, 'scrollTo').mockImplementation(((options: ScrollToOptions) => {
    window.scrollY = options.top!
  }) as typeof window.scrollTo)
})

afterEach(() => {
  document.body.replaceChildren()
  window.scrollY = 0
  vi.restoreAllMocks()
})

describe('progressOf', () => {
  const stay = { comes: 100, there: 200, leaves: 300, gone: 400 }

  it.each([[50, 0, 0], [150, 0.5, 0], [250, 1, 0], [350, 1, 0.5], [500, 1, 1]])('at %i it has come %f and left %f', (place, entered, left) => {
    expect(progressOf(stay, place)).toEqual({ entered, left })
  })

  it('is there from the start when a scene has no way in', () => {
    expect(progressOf({ ...stay, comes: 200 }, 0).entered).toBe(1)
  })
})

describe('beatsOf', () => {
  const stay = { comes: 100, there: 200, leaves: 300, gone: 400 }

  it('shows one moment for as long as the scene holds', () => {
    expect(beatsOf(stay, 'journey', '0.36')).toEqual([{ rest: 200, until: 300, shot: 'journey', time: 0.36, still: true }])
  })

  it('plays a shot while the words hold, and has a still only for its end', () => {
    expect(beatsOf(stay, 'helm', '0 1')).toEqual([
      { rest: 200, shot: 'helm', time: 0, still: false, plays: true },
      { rest: 300, shot: 'helm', time: 1, still: true },
    ])
  })
})

describe('coveredShare', () => {
  it.each([
    ['nothing is there', [], 0], ['a pane is below', [{ top: 1200, bottom: 1500 }], 0],
    ['a pane is above', [{ top: -900, bottom: -100 }], 0], ['a pane fills the screen', [{ top: 0, bottom: SCREEN }], 1],
  ])('when %s', (_where, panes, share) => {
    expect(coveredShare(panes, 0, SCREEN)).toBe(share)
  })

  it('grows with the part of the panes that is on the screen', () => {
    const at = (height: number) => coveredShare([{ top: 0, bottom: height }], 0, SCREEN)
    expect(at(200)).toBeGreaterThan(at(100))
    expect(coveredShare([{ top: 0, bottom: 100 }, { top: 950, bottom: 1500 }], 0, SCREEN)).toBeCloseTo(at(150))
  })
})

describe('Flow', () => {
  it('gives the film one moment for each scene, in the order of the page', () => {
    const beats = new Flow(root).measure(WIDTH, SCREEN)
    expect(beats.map(({ rest, shot, time }) => [rest, shot, time])).toEqual([
      [500, 'journey', 0], [1500, 'journey', 1], [2500, 'helm', 0], [2900, 'helm', 1],
    ])
    expect(root.classList.contains('is-flowing')).toBe(true)
  })

  it('brings the parts of a scene from different sides, one after another, and puts them exactly in place', () => {
    const flow = new Flow(root)
    flow.measure(WIDTH, SCREEN)
    go(flow, 100)
    const [first, second] = [heading(), root.querySelector<HTMLElement>('p')!]
    expect(first.style.transform).toMatch(/translate\(-/)
    expect(second.style.transform).toMatch(/translate\(\d/)
    expect(Number(first.style.opacity)).toBeGreaterThan(Number(second.style.opacity))
    go(flow, 700)
    for (const part of [first, second]) expect(part.style).toMatchObject({ transform: 'none', opacity: '1' })
  })

  it('shows only the scenes that are on their way, and lets only the one that is there be clicked', () => {
    const flow = new Flow(root)
    flow.measure(WIDTH, SCREEN)
    go(flow, 700)
    expect(shown()).toEqual([true, false, false])
    expect(scenes()[0]!.classList.contains('is-near')).toBe(true)
    go(flow, 1100)
    expect(shown()).toEqual([true, true, false])
    expect(scenes().some((scene) => scene.classList.contains('is-near'))).toBe(false)
    go(flow, 1700)
    expect(shown()).toEqual([false, true, false])
  })

  it('looks the same at a place whether the page came from above or from below', () => {
    const flow = new Flow(root)
    flow.measure(WIDTH, SCREEN)
    go(flow, 250)
    const before = heading().getAttribute('style')
    go(flow, 2700)
    go(flow, 250)
    expect(heading().getAttribute('style')).toBe(before)
  })

  it('builds the app from its panels, and shows the whole picture once they have joined', () => {
    const flow = new Flow(root)
    flow.measure(WIDTH, SCREEN)
    const frame = root.querySelector('.glass')!
    go(flow, 1250)
    expect(tiles()).toHaveLength(4)
    expect(new Set(tiles().map((tile) => tile.style.transform)).size).toBe(4)
    expect(frame.classList.contains('is-built')).toBe(false)
    go(flow, 1600)
    expect(frame.classList.contains('is-built')).toBe(true)
    expect(tiles().map((tile) => tile.style.opacity)).toEqual(['0', '0', '0', '0'])
  })

  it('lets the film step back for a pane, and not for words', () => {
    const flow = new Flow(root)
    flow.measure(WIDTH, SCREEN)
    expect(go(flow, 700)).toBe(0)
    expect(go(flow, 1700)).toBe(1)
    expect(flow.dimness).toBe(1)
    expect(go(flow, 2700)).toBe(0)
  })

  it('keeps a scene in the middle of the screen when the page is already past it', () => {
    const flow = new Flow(root)
    flow.measure(WIDTH, SCREEN)
    window.scrollY = 1500
    flow.show(1100, 1500)
    // Gone at 1200, so the page is 300 pixels ahead.
    expect(scenes()[0]!.querySelector<HTMLElement>('.scene-stage')!.style.translate).toBe('0px 300px')
  })

  it.each([
    ['a scene is there', 700, 1, undefined],
    ['the page is above the first scene', 300, 1, undefined],
    ['it is on its way down', 1200, 1, 1500],
    ['one press of a key has moved it down', 940, 1, 1500],
    ['it has barely moved down', 910, 1, 900],
    ['it is on its way up', 1200, -1, 900],
    ['one press of a key has moved it up', 1460, -1, 900],
    ['it has barely moved up', 1490, -1, 1500],
    ['a rounded position is all that is missing', 1499, 1, undefined],
  ])('when %s, a page that stops there goes on to the right place', (_where, scroll, direction, place) => {
    const flow = new Flow(root)
    flow.measure(WIDTH, SCREEN)
    expect(flow.restNear(scroll, direction)).toBe(place)
  })

  it.each([
    ['down', 1700, 1, 1884],
    ['up', 1700, -1, 1516],
    ['up to where the page begins', 700, -1, 500],
  ])('stands ready to leave for someone who goes %s', (_way, scroll, direction, place) => {
    const flow = new Flow(root)
    flow.measure(WIDTH, SCREEN)
    expect(flow.standReady(scroll, direction)).toBe(place)
  })

  it.each([
    ['between two scenes', 1200, 1],
    ['while the film plays under the words', 2600, 1],
  ])('does not stand ready %s', (_where, scroll, direction) => {
    const flow = new Flow(root)
    flow.measure(WIDTH, SCREEN)
    expect(flow.standReady(scroll, direction)).toBeUndefined()
  })

  it('shows the same moment of the film wherever a scene stands ready', () => {
    const flow = new Flow(root)
    const beats = flow.measure(WIDTH, SCREEN)
    for (const [scene, from] of [[0, 500], [1, 1500]] as const) {
      for (const direction of [-1, 1]) expect(positionAt(beats, flow.standReady(from + 200, direction)!)).toBe(scene)
    }
  })

  describe('when a scene stands ready below', () => {
    let flow: Flow

    beforeEach(() => {
      flow = new Flow(root)
      flow.measure(WIDTH, SCREEN)
      go(flow, 1700)
      go(flow, flow.standReady(1700, 1)!)
    })

    it.each([
      ['far back', 1784, 900],
      ['back by one key press', 1844, 900],
      ['back by a touch', 1853, undefined],
      ['on by a touch', 1895, undefined],
    ])('a movement %s leads to the right place', (_how, scroll, place) => {
      go(flow, scroll)
      expect(flow.restNear(scroll, -1)).toBe(place)
    })

    it('a link to that same scene is no movement away from it', () => {
      root.insertAdjacentHTML('beforeend', '<a href="#here"><span>Here</span></a>')
      root.querySelector('span')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      go(flow, 1620)
      expect(flow.restNear(1620, -1)).toBeUndefined()
    })

    it('someone who comes back to it from another scene can read it again', () => {
      go(flow, 2600)
      go(flow, 1700)
      expect(flow.restNear(1700, -1)).toBeUndefined()
    })
  })

  it('leads on when the reader turns around, from the scene that stands ready above', () => {
    const flow = new Flow(root)
    flow.measure(WIDTH, SCREEN)
    go(flow, flow.standReady(1700, -1)!)
    go(flow, 1616)
    expect(flow.restNear(1616, 1)).toBe(2500)
  })

  it('never moves an ordinary page by itself', () => {
    heights[1] = 1100
    const flow = new Flow(root)
    flow.measure(WIDTH, SCREEN)
    expect(flow.restNear(1200, 1)).toBeUndefined()
  })

  it('leaves the last scene in place, for the page ends below it', () => {
    const flow = new Flow(root)
    flow.measure(WIDTH, SCREEN)
    go(flow, 9000)
    expect(shown()).toEqual([false, false, true])
  })

  it('stays an ordinary page when a scene does not fit on the screen, with the film dimmed behind the words', () => {
    heights[1] = 1100
    const flow = new Flow(root)
    const beats = flow.measure(WIDTH, SCREEN)
    expect(root.classList.contains('is-flowing')).toBe(false)
    expect(beats.map(({ rest }) => rest)).toEqual([100, 1100, 1850, 2350])
    expect(go(flow, 0)).toBe(0)
    expect(flow.dimness).toBe(0.7)
    expect(heading().style.transform).toBe('')
  })

  it('keeps the reader at the same scene when the window changes size', () => {
    const flow = new Flow(root)
    flow.measure(WIDTH, SCREEN)
    go(flow, 1500)
    const before = flow.bookmark
    tops = [0, 700, 1400]
    screen = 700
    flow.measure(WIDTH, 700)
    expect(window.scrollY).toBe(1050)
    go(flow, 1050)
    expect(flow.bookmark).toEqual(before)
  })

  it('tells when the scenes have other places than before', () => {
    const flow = new Flow(root)
    flow.measure(WIDTH, SCREEN)
    expect(flow.rearranged).toBe(true)
    flow.measure(WIDTH, SCREEN)
    expect(flow.rearranged).toBe(false)
    heights[1] = 1100
    flow.measure(WIDTH, SCREEN)
    expect(flow.rearranged).toBe(true)
  })

  it.each([
    ['in the middle of a scene', 1700, 1100],
    ['at its start', 1500, 1100],
    ['halfway to the next scene', 2200, 1475],
  ])('a reader %s is at the same scene when the page becomes an ordinary one', (_where, from, to) => {
    const flow = new Flow(root)
    flow.measure(WIDTH, SCREEN)
    go(flow, from)
    heights[1] = 1100
    flow.measure(WIDTH, SCREEN)
    expect(window.scrollY).toBe(to)
  })

  it.each([
    ['at a scene', 1100, 1700],
    ['a little below it', 1150, 1900],
    ['closer to the next one', 1700, 2500],
    ['at the top', 0, 500],
  ])('a reader %s finds a scene that has arrived when the scenes take turns again', (_where, from, to) => {
    heights[1] = 1100
    const flow = new Flow(root)
    flow.measure(WIDTH, SCREEN)
    go(flow, from)
    heights[1] = 600
    flow.measure(WIDTH, SCREEN)
    expect(window.scrollY).toBe(to)
  })

  it('stays where it is when the reader comes back from another window', async () => {
    const flow = new Flow(root)
    flow.measure(WIDTH, SCREEN)
    go(flow, 100)
    const link = root.querySelector('a')!
    Object.assign(link, { matches: (selector: string) => selector === ':focus-visible' })
    link.focus()
    await vi.waitFor(() => expect(window.scrollY).toBe(2700))
    go(flow, 100)
    window.dispatchEvent(new Event('blur'))
    link.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
    await new Promise((resolve) => requestAnimationFrame(resolve))
    expect(window.scrollY).toBe(100)
  })

  it('goes to the scene of a word that a search in the page finds, and stays put while the mouse selects', () => {
    const flow = new Flow(root)
    flow.measure(WIDTH, SCREEN)
    go(flow, 100)
    const text = root.querySelector('a')!.firstChild!
    const select = (from: number, to: number) => {
      document.getSelection()!.setBaseAndExtent(text, from, text, to)
      document.dispatchEvent(new Event('selectionchange'))
    }
    select(0, 0)
    select(0, 2)
    expect(window.scrollY).toBe(100)
    document.getSelection()!.removeAllRanges()
    document.dispatchEvent(new Event('selectionchange'))
    select(0, 4)
    expect(window.scrollY).toBe(2700)
    go(flow, 100)
    select(1, 3)
    expect(window.scrollY).toBe(2700)
  })

  it('starts at a bookmark from another layout', () => {
    new Flow(root, { scene: 2, share: 0.25 }).measure(WIDTH, SCREEN)
    expect(window.scrollY).toBe(2600)
  })

  it('goes to the scene of a link that gets the focus from the keyboard', async () => {
    const flow = new Flow(root)
    flow.measure(WIDTH, SCREEN)
    go(flow, 100)
    const link = root.querySelector('a')!
    Object.assign(link, { matches: (selector: string) => selector === ':focus-visible' })
    link.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
    await vi.waitFor(() => expect(window.scrollY).toBe(2700))
  })

  it('leaves the page as it found it when it stops', () => {
    const before = root.innerHTML
    const flow = new Flow(root)
    flow.measure(WIDTH, SCREEN)
    go(flow, 1250)
    flow.stop()
    expect(root.classList.contains('is-flowing')).toBe(false)
    expect(root.innerHTML.replaceAll(' style=""', '').replaceAll('class="glass "', 'class="glass"')).toBe(before)
  })
})
