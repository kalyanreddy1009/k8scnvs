// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vitest'
import { coveredShare, fadeWords, measurePage } from './passages'
import type { PageLayout } from './passages'

type Passage = PageLayout['passages'][number]
type Pane = PageLayout['panes'][number]

const SCREEN = 1000

/** jsdom does not lay out the page, so each element is given the box it would have. */
function place(element: Element, top: number, height: number): void {
  Object.defineProperty(element, 'getBoundingClientRect', {
    value: () => ({ top, bottom: top + height, height, left: 0, right: 0, width: 0, x: 0, y: top, toJSON: () => ({}) }),
  })
}

function sizeOf(element: Element, offsetHeight: number): void {
  Object.defineProperty(element, 'offsetHeight', { value: offsetHeight, configurable: true })
}

function copyOf(): HTMLElement {
  return document.createElement('div')
}

function passageFrom(from: number, to: number, fades = true): Passage {
  return { copy: copyOf(), from, to, fades }
}

/** Two beats: a single moment, then a beat with two moments. Their words sit at page positions 400 and 1400. */
function twoBeatPage(): HTMLElement {
  const root = document.createElement('main')
  root.innerHTML = `
    <section data-shot="journey" data-time="0.4"><div class="beat-copy">First</div></section>
    <section data-shot="helm" data-time="0 1"><div class="beat-copy">Second</div></section>
    <div class="pane"></div>
  `
  document.body.append(root)
  const [first, second] = root.querySelectorAll<HTMLElement>('.beat-copy')
  // With the reading line at the middle of a 1000 pixel screen, a 200 pixel tall block at 400 is read at 0.
  place(first!, 400, 200)
  sizeOf(first!, 100)
  place(second!, 1400, 200)
  sizeOf(second!, 100)
  place(root.querySelector('.pane')!, 2000, 300)
  return root
}

afterEach(() => {
  document.body.replaceChildren()
  window.scrollY = 0
})

describe('coveredShare', () => {
  it('is 0 when no pane covers the screen', () => {
    expect(coveredShare([], 0, SCREEN)).toBe(0)
  })

  it('is 0 while the pane lies below the screen or above it', () => {
    const below: Pane = { top: 1200, bottom: 1500 }
    const above: Pane = { top: 0, bottom: 300 }
    expect(coveredShare([below], 0, SCREEN)).toBe(0)
    expect(coveredShare([above], 1000, SCREEN)).toBe(0)
  })

  it('is 1 when a pane fills the whole screen', () => {
    expect(coveredShare([{ top: 0, bottom: SCREEN }], 0, SCREEN)).toBe(1)
  })

  it('grows as more of the screen is covered, and stays below 1 at first', () => {
    const shares = [0.1, 0.2, 0.3].map((height) => coveredShare([{ top: 0, bottom: height * SCREEN }], 0, SCREEN))
    expect(shares[0]).toBeGreaterThan(0)
    expect(shares[1]).toBeGreaterThan(shares[0]!)
    expect(shares[2]).toBeGreaterThan(shares[1]!)
    expect(shares[2]).toBeLessThan(1)
  })

  it('counts only the part of a pane that is on screen', () => {
    const partlyVisible = coveredShare([{ top: 900, bottom: 1300 }], 0, SCREEN)
    expect(partlyVisible).toBeCloseTo(coveredShare([{ top: 900, bottom: 1000 }], 0, SCREEN))
  })

  it('adds up the panes that cover the screen', () => {
    const two = coveredShare([{ top: 0, bottom: 100 }, { top: 300, bottom: 400 }], 0, SCREEN)
    expect(two).toBeCloseTo(coveredShare([{ top: 0, bottom: 200 }], 0, SCREEN))
  })
})

describe('fadeWords', () => {
  it('leaves words at their place fully visible', () => {
    const copy = copyOf()
    fadeWords([{ copy, from: 500, to: 700, fades: true }], 500, SCREEN)
    expect(copy.style.opacity).toBe('1')
  })

  it('keeps words fully visible while the page is between their first and last place', () => {
    const copy = copyOf()
    fadeWords([{ copy, from: 500, to: 700, fades: true }], 650, SCREEN)
    expect(copy.style.opacity).toBe('1')
  })

  it('fades words more the further the page is from them', () => {
    const copy = copyOf()
    const passage = { copy, from: 500, to: 500, fades: true }
    fadeWords([passage], 200, SCREEN)
    const near = Number(copy.style.opacity)
    fadeWords([passage], 100, SCREEN)
    const far = Number(copy.style.opacity)
    expect(far).toBeGreaterThan(0)
    expect(near).toBeLessThan(1)
    expect(far).toBeLessThan(near)
  })

  it('hides words that are far from their place', () => {
    const copy = copyOf()
    fadeWords([{ copy, from: 500, to: 700, fades: true }], 0, SCREEN)
    expect(copy.style.opacity).toBe('0')
    fadeWords([{ copy, from: 500, to: 700, fades: true }], 3000, SCREEN)
    expect(copy.style.opacity).toBe('0')
  })

  it('never fades words marked as not fading, however far away', () => {
    const copy = copyOf()
    fadeWords([{ copy, from: 500, to: 500, fades: false }], 0, SCREEN)
    expect(copy.style.opacity).toBe('1')
  })

  it('works out each passage from the current scroll position', () => {
    const copy = copyOf()
    const passage = passageFrom(500, 500)
    passage.copy = copy
    fadeWords([passage], 0, SCREEN)
    expect(copy.style.opacity).toBe('0')
    fadeWords([passage], 500, SCREEN)
    expect(copy.style.opacity).toBe('1')
  })
})

describe('measurePage', () => {
  it('gives one beat per moment, with the still flag and the reading order', () => {
    const { beats } = measurePage(twoBeatPage(), SCREEN)
    expect(beats).toEqual([
      { rest: 0, shot: 'journey', time: 0.4, still: true },
      { rest: 1000, shot: 'helm', time: 0, still: false },
      { rest: 1001, shot: 'helm', time: 1, still: true },
    ])
  })

  it('places the rest positions of the beats in increasing order', () => {
    const rests = measurePage(twoBeatPage(), SCREEN).beats.map((beat) => beat.rest)
    expect(rests).toEqual([...rests].sort((a, b) => a - b))
    expect(new Set(rests).size).toBe(rests.length)
  })

  it('gives a beat without a time the first moment of its shot, as a still', () => {
    const root = document.createElement('main')
    root.innerHTML = '<section data-shot="helm"><div class="beat-copy">No time</div></section>'
    document.body.append(root)
    place(root.querySelector('.beat-copy')!, 400, 200)
    expect(measurePage(root, SCREEN).beats).toEqual([{ rest: 0, shot: 'helm', time: 0, still: true }])
  })

  it('records one passage per beat, read at the same place as the beat', () => {
    const { beats, passages } = measurePage(twoBeatPage(), SCREEN)
    expect(passages.map(({ from, to }) => [from, to])).toEqual([[0, 0], [1000, 1000]])
    expect(passages.map(({ from }) => from)).toEqual([beats[0]!.rest, beats[1]!.rest])
    expect(passages.every(({ fades }) => fades)).toBe(true)
  })

  it.each([[800, true], [801, false]])('words %i pixels tall on a 1000 pixel screen fade: %s', (height, fades) => {
    const root = twoBeatPage()
    sizeOf(root.querySelector('.beat-copy')!, height)
    expect(measurePage(root, SCREEN).passages[0]!.fades).toBe(fades)
  })

  it('words taller than 80% of the screen stay in full view however far the page moves', () => {
    const root = twoBeatPage()
    sizeOf(root.querySelector('.beat-copy')!, 900)
    const { passages } = measurePage(root, SCREEN)
    fadeWords(passages, 5000, SCREEN)
    expect(passages[0]!.copy.style.opacity).toBe('1')
  })

  it('measures the panes in page coordinates, so the scroll position is added', () => {
    window.scrollY = 300
    const { beats, panes } = measurePage(twoBeatPage(), SCREEN)
    expect(panes).toEqual([{ top: 2300, bottom: 2600 }])
    expect(beats[0]!.rest).toBe(300)
  })

  it('holds a sticky passage between the place it first sits and the place it must leave', () => {
    const root = document.createElement('main')
    root.innerHTML = '<section data-shot="journey" data-time="0 1"><div class="beat-copy">Held</div></section>'
    document.body.append(root)
    const section = root.querySelector<HTMLElement>('section')!
    const copy = root.querySelector<HTMLElement>('.beat-copy')!
    copy.style.position = 'sticky'
    copy.style.top = '0px'
    place(section, 0, 2000)
    sizeOf(copy, 100)
    const { beats, passages } = measurePage(root, SCREEN)
    expect(passages.map(({ from, to }) => [from, to])).toEqual([[0, 1900]])
    expect(beats.map(({ rest }) => rest)).toEqual([0, 1900])
  })

  it('gives a beat without words its picture but no passage', () => {
    const root = document.createElement('main')
    root.innerHTML = '<section data-shot="learn" data-time="0.5"></section>'
    document.body.append(root)
    place(root.querySelector('section')!, 1000, 0)
    const { beats, passages } = measurePage(root, SCREEN)
    expect(beats).toEqual([{ rest: 500, shot: 'learn', time: 0.5, still: true }])
    expect(passages).toEqual([])
  })

  it('measures an empty page as having no beats, passages or panes', () => {
    const root = document.createElement('main')
    expect(measurePage(root, SCREEN)).toEqual({ beats: [], passages: [], panes: [] })
  })
})
