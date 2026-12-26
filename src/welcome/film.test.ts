// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startFilm } from './film'
import type { Film } from './film'

/** Shared with the module mocks below, which are hoisted above the imports. */
const world = vi.hoisted(() => ({
  live: true,
  widest: 7680,
  failing: new Set<string>(),
  reels: new Map<string, unknown>(),
  projector: undefined as unknown,
  beats: [] as unknown[],
  rest: undefined as number | undefined,
  ready: undefined as number | undefined,
  measured: false,
  rearranged: true,
  flow: undefined as unknown,
}))

vi.mock('./projector', () => ({
  createProjector: vi.fn(() => {
    const projector = { live: world.live, widest: world.widest, resize: vi.fn(), draw: vi.fn(), close: vi.fn() }
    world.projector = projector
    return projector
  }),
}))

vi.mock('./reel', () => {
  /** A shot whose pictures are simply the frame numbers asked for. The shot is the first word of the file name. */
  class FakeReel {
    readonly shot: string
    last: number | undefined = 10
    failure: Error | undefined
    ready = true
    load = vi.fn()
    rest = vi.fn()
    close = vi.fn()
    at = vi.fn((frame: number) => (this.ready ? { first: { shot: this.shot, frame }, second: undefined, mix: 0 } : undefined))

    constructor(url: string) {
      this.shot = url.split('/').pop()!.split('-')[0]!
      this.failure = world.failing.has(this.shot) ? new Error(`${this.shot} could not be read`) : undefined
      world.reels.set(this.shot, this)
    }
  }
  return { Reel: FakeReel }
})

vi.mock('./flow', () => ({
  /** The scenes themselves have their own tests. This one only says where the moments of the film are. */
  Flow: class {
    bookmark = { scene: 1, share: 0.5 }
    dimness = 0.4
    get rearranged() {
      return world.rearranged
    }

    measure = vi.fn(() => world.beats)
    show = vi.fn(() => 0)
    restNear = vi.fn(() => world.rest)
    standReady = vi.fn(() => world.ready)
    measured = vi.fn(() => world.measured)
    stop = vi.fn()

    constructor() {
      world.flow = this
    }
  },
}))

interface FakeFlow {
  measure: ReturnType<typeof vi.fn>
  show: ReturnType<typeof vi.fn>
  restNear: ReturnType<typeof vi.fn>
  standReady: ReturnType<typeof vi.fn>
  stop: ReturnType<typeof vi.fn>
}

interface FakeReel {
  shot: string
  failure: Error | undefined
  ready: boolean
  load: ReturnType<typeof vi.fn>
  rest: ReturnType<typeof vi.fn>
  close: ReturnType<typeof vi.fn>
}

interface FakeProjector {
  live: boolean
  draw: ReturnType<typeof vi.fn>
  resize: ReturnType<typeof vi.fn>
  close: ReturnType<typeof vi.fn>
}

interface DrawnView {
  first: { shot: string; frame: number }
  second?: { shot: string; frame: number } | undefined
  sharp?: unknown
  sharpness: number
  arrival: number
}

const reelOf = (shot: string) => world.reels.get(shot) as FakeReel
const projectorOf = () => world.projector as FakeProjector
const flowOf = () => world.flow as FakeFlow
/** Where the scenes were told to be, one number for each step. */
const glided = () => flowOf().show.mock.calls.map(([place]) => place as number)
const frames = () => projectorOf().draw.mock.calls.map(([view]) => view as DrawnView)
const SHOTS = ['journey', 'helm', 'learn']

/** Animation frames are queued here and run only when the test steps time forward. */
let clock = 1000
let queue: Array<{ id: number; callback: FrameRequestCallback }> = []
let nextId = 1
const resizeObservers: Array<{ callback: () => void; disconnect: ReturnType<typeof vi.fn> }> = []
const flush = () => new Promise((resolve) => setTimeout(resolve))

/** Moves the clock on, and runs the animation frames that were waiting. */
function advance(milliseconds: number) {
  clock += milliseconds
  const due = queue
  queue = []
  for (const { callback } of due) callback(clock)
}

/** Steps for about `milliseconds`, stopping early when nothing is waiting. */
function runFor(milliseconds: number, stepMs = 16.7) {
  for (let elapsed = 0; elapsed < milliseconds && queue.length > 0; elapsed += stepMs) advance(stepMs)
}

/** Steps until nothing is waiting, or until `limit` steps have passed. */
function runUntilIdle(stepMs = 100, limit = 300) {
  for (let step = 0; step < limit && queue.length > 0; step += 1) advance(stepMs)
}

class FakeResizeObserver {
  readonly disconnect = vi.fn()
  readonly callback: () => void

  constructor(callback: () => void) {
    this.callback = callback
    resizeObservers.push(this)
  }

  observe() {}
}

const beat = (shot: string, rest: number, still = false) => ({ rest, shot, time: 0, still })

/** Three chapters, one after another. Only the first has no still picture. */
function threeShots() {
  world.beats = [beat('journey', 0), beat('helm', 1000), beat('learn', 2000)]
}

/** One moment with a still picture, which only a page at rest can show. */
function withStill() {
  world.beats = [beat('journey', 0, true)]
}

let root: HTMLElement
let stage: HTMLElement

beforeEach(() => {
  clock = 1000
  queue = []
  nextId = 1
  world.live = true
  world.failing = new Set()
  world.reels = new Map()
  world.projector = undefined
  world.rest = undefined
  world.ready = undefined
  world.measured = false
  world.rearranged = true
  resizeObservers.length = 0
  vi.clearAllMocks()
  threeShots()

  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    const id = nextId
    nextId += 1
    queue.push({ id, callback })
    return id
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    queue = queue.filter((entry) => entry.id !== id)
  })
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, blob: async () => new Blob(['still']) })))
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ close: vi.fn() })))
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  })

  root = document.createElement('main')
  root.className = 'film'
  root.innerHTML = '<div class="film-stage"><canvas></canvas></div>'
  document.body.append(root)
  stage = root.querySelector<HTMLElement>('.film-stage')!
  Object.defineProperty(stage, 'clientHeight', { configurable: true, value: 800 })
  Object.defineProperty(stage, 'clientWidth', { configurable: true, value: 1280 })
})

/** Films started by a test. Each one is stopped afterwards, so its window listeners cannot reach the next test. */
let films: Film[] = []

afterEach(() => {
  for (const film of films) film.stop()
  films = []
  document.body.replaceChildren()
  window.scrollY = 0
  delete (window as unknown as { matchMedia?: unknown }).matchMedia
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function start(): { film: Film; onFail: ReturnType<typeof vi.fn> } {
  const onFail = vi.fn()
  const film = startFilm(root, onFail)!
  films.push(film)
  return { film, onFail }
}

describe('startFilm', () => {
  it('starts playing on the opening moment of the first shot', () => {
    start()
    // The page is marked as playing once the first picture has been drawn.
    runFor(100, 16.7)
    expect(root.classList.contains('is-playing')).toBe(true)
    expect(root.dataset.moment).toBe('journey:0')
  })

  it('says the mist can move only when the graphics card is there', () => {
    world.live = false
    expect(start().film.canLive).toBe(false)
  })

  it.each([
    ['on a computer without a graphics card', false, false],
    ['with the mist paused on a graphics card', true, true],
  ])('sharpens the still %s until it is sharp, then stops the loop', async (_where, projectorLive, pause) => {
    world.live = projectorLive
    withStill()
    const { film } = start()
    if (pause) film.setLive(false)
    runFor(200, 100)
    // The still is downloaded on a later turn, which schedules the next step.
    await flush()
    runUntilIdle()
    const last = frames().at(-1)!
    expect(last.sharp).toBeDefined()
    expect(last.sharpness).toBe(1)
    expect(last.arrival).toBe(1)
    expect(queue).toHaveLength(0)
  })

  it('draws at most about every 30 ms while the mist moves and the page rests', () => {
    start()
    runFor(200, 16.7)
    const before = frames().length
    runFor(1000, 16.7)
    const drawn = frames().length - before
    expect(drawn).toBeGreaterThanOrEqual(20)
    expect(drawn).toBeLessThanOrEqual(36)
  })

  it('stops the loop after twenty seconds without scrolling or pointer movement', () => {
    start()
    runFor(10_000, 100)
    expect(queue).toHaveLength(1)
    runFor(11_000, 100)
    expect(queue).toHaveLength(0)
  })

  it('starts the loop again when the pointer moves after it has stopped', () => {
    start()
    runFor(25_000, 100)
    expect(queue).toHaveLength(0)
    window.dispatchEvent(new Event('pointermove'))
    expect(queue).toHaveLength(1)
  })

  it('does not start anything when the pointer moves and there is no live motion', () => {
    world.live = false
    start()
    runUntilIdle()
    expect(queue).toHaveLength(0)
    window.dispatchEvent(new Event('pointermove'))
    expect(queue).toHaveLength(0)
  })

  it('draws on the very next step after the canvas changes size', () => {
    start()
    advance(40)
    advance(40)
    const before = frames().length
    Object.defineProperty(stage, 'clientWidth', { configurable: true, value: 1000 })
    resizeObservers[0]!.callback()
    advance(5)
    expect(frames().length).toBe(before + 1)
  })

  it('finishes the opening when the mist is paused in the middle of it', () => {
    const { film } = start()
    runFor(1000, 100)
    expect(frames().at(-1)!.arrival).toBeLessThan(1)
    film.setLive(false)
    runUntilIdle(100, 100)
    expect(frames().at(-1)!.arrival).toBe(1)
    expect(queue).toHaveLength(0)
  })

  it('leaves out a chapter whose reel fails while the page is playing, and keeps drawing the rest', () => {
    const { onFail } = start()
    runFor(3000, 100)
    reelOf('helm').failure = new Error('helm could not be read')
    const before = frames().length
    window.scrollY = 2000
    window.dispatchEvent(new Event('scroll'))
    runUntilIdle(100, 100)
    const later = frames().slice(before)
    expect(later.length).toBeGreaterThan(0)
    expect(later.map(({ first }) => first.shot)).not.toContain('helm')
    expect(later.at(-1)!.first.shot).toBe('learn')
    expect(onFail).not.toHaveBeenCalled()
  })

  it('leaves out a chapter whose reel fails when the page was opened at that chapter', () => {
    world.failing.add('helm')
    window.scrollY = 1000
    const { onFail } = start()
    runUntilIdle(100, 100)
    const shots = frames().flatMap(({ first, second }) => [first.shot, second?.shot])
    expect(shots).toContain('journey')
    expect(shots).not.toContain('helm')
    expect(onFail).not.toHaveBeenCalled()
  })

  it('calls onFail once when the first shot fails, and closes everything', () => {
    world.failing.add('journey')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { onFail } = start()
    expect(onFail).toHaveBeenCalledTimes(1)
    for (const shot of SHOTS) expect(reelOf(shot).close).toHaveBeenCalledTimes(1)
    expect(projectorOf().close).toHaveBeenCalledTimes(1)
    expect(resizeObservers[0]!.disconnect).toHaveBeenCalled()
    expect(queue).toHaveLength(0)
    warn.mockRestore()
  })

  it('moves the scenes smoothly to the place the page has jumped to, and stops there exactly', () => {
    start()
    runFor(100)
    window.scrollY = 300
    window.dispatchEvent(new Event('scroll'))
    flowOf().show.mockClear()
    runFor(3000)
    const places = glided()
    expect(places[0]).toBeGreaterThan(0)
    expect(places[0]).toBeLessThan(30)
    expect(places).toEqual([...places].sort((a, b) => a - b))
    expect(places.at(-1)).toBe(300)
  })

  it('comes in from nearby after a link that jumps far, from the side it came from', () => {
    start()
    runFor(100)
    window.scrollY = 5000
    window.dispatchEvent(new Event('scroll'))
    flowOf().show.mockClear()
    advance(16)
    expect(glided()[0]).toBeGreaterThan(5000 - 0.7 * 800)
    expect(glided()[0]).toBeLessThan(5000)
  })

  describe('when the page stops between two scenes', () => {
    const scrollTo = vi.fn()

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      vi.stubGlobal('scrollTo', scrollTo)
      scrollTo.mockClear()
      world.rest = 500
      start()
      window.scrollY = 300
      window.dispatchEvent(new Event('scroll'))
    })

    afterEach(() => vi.useRealTimers())

    it('goes on to one of them, once, in the direction it was going', () => {
      vi.advanceTimersByTime(100)
      expect(scrollTo).not.toHaveBeenCalled()
      vi.advanceTimersByTime(100)
      expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 500, behavior: 'instant' })
      expect(flowOf().restNear).toHaveBeenLastCalledWith(300, 1)
    })

    it('stands ready a moment after the scene is there, and still knows where the reader was going', () => {
      world.rest = undefined
      world.ready = 390
      vi.advanceTimersByTime(700)
      expect(scrollTo).not.toHaveBeenCalled()
      vi.advanceTimersByTime(100)
      expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 390, behavior: 'instant' })
      window.scrollY = 390
      window.dispatchEvent(new Event('scroll'))
      window.scrollY = 380
      window.dispatchEvent(new Event('scroll'))
      vi.advanceTimersByTime(200)
      expect(flowOf().restNear).toHaveBeenLastCalledWith(380, -1)
    })

    it('does not take its own jump back for a change of direction', () => {
      world.rest = 290
      vi.advanceTimersByTime(200)
      window.scrollY = 290
      window.dispatchEvent(new Event('scroll'))
      vi.advanceTimersByTime(200)
      expect(flowOf().restNear).toHaveBeenLastCalledWith(290, 1)
    })

    it.each([
      ['finger', new Event('touchstart'), Object.assign(new Event('touchend'), { touches: [] })],
      ['mouse button', new MouseEvent('mousedown'), new MouseEvent('mousemove', { buttons: 0 })],
    ])('waits until the %s that holds it lets go', (_hand, press, release) => {
      window.dispatchEvent(press)
      vi.advanceTimersByTime(1000)
      expect(scrollTo).not.toHaveBeenCalled()
      window.dispatchEvent(release)
      vi.advanceTimersByTime(200)
      expect(scrollTo).toHaveBeenCalledTimes(1)
    })

    it('does nothing any more once the film has stopped', () => {
      films.at(-1)!.stop()
      vi.advanceTimersByTime(1000)
      expect(scrollTo).not.toHaveBeenCalled()
    })
  })

  it.each([[true, 5], [false, 0]])('when the scenes have other places is %s, they are at place %i right away', (rearranged, place) => {
    start()
    runUntilIdle()
    world.rearranged = rearranged
    flowOf().measure.mockImplementation(() => {
      window.scrollY = 5
      return world.beats
    })
    resizeObservers[0]!.callback()
    expect(glided().at(-1)).toBe(place)
  })

  it.each([[false, 1], [true, 0]])('when the page still flows is %s, it moves %i times to an answer that opens', (flowing, times) => {
    root.insertAdjacentHTML('beforeend', '<details open><summary>What?</summary>This.</details>')
    start()
    root.classList.toggle('is-flowing', flowing)
    const answer = root.querySelector('details')!
    answer.scrollIntoView = vi.fn()
    answer.dispatchEvent(new Event('toggle'))
    expect(answer.scrollIntoView).toHaveBeenCalledTimes(times)
  })

  it('measures the scenes again before it looks at a scroll position that a smaller window has moved', () => {
    start()
    runUntilIdle()
    const { measure, show } = flowOf()
    measure.mockClear()
    show.mockClear()
    window.dispatchEvent(new Event('resize'))
    window.dispatchEvent(new Event('scroll'))
    expect(measure).toHaveBeenCalledTimes(1)
    expect(measure.mock.invocationCallOrder[0]).toBeLessThan(show.mock.invocationCallOrder[0]!)
  })

  it('leaves the scenes where they are when only the toolbar of a phone comes or goes', () => {
    start()
    world.measured = true
    flowOf().measure.mockClear()
    window.dispatchEvent(new Event('resize'))
    expect(flowOf().measure).not.toHaveBeenCalled()
  })

  it('dims the film as far as the scenes say, and takes that back when it stops', () => {
    const { film } = start()
    expect(stage.style.getPropertyValue('--dimness')).toBe('0.400')
    film.stop()
    expect(stage.style.getPropertyValue('--dimness')).toBe('')
    expect(flowOf().stop).toHaveBeenCalledTimes(1)
  })

  it('draws with fewer pixels only while something moves on a slow computer', () => {
    const { film } = start()
    const canvas = root.querySelector('canvas')!
    runFor(3000, 40)
    const full = canvas.width
    for (let scroll = 100; scroll <= 1000; scroll += 25) {
      window.scrollY = scroll
      window.dispatchEvent(new Event('scroll'))
      advance(40)
    }
    expect(canvas.width).toBe(full * 0.75)
    film.setLive(false)
    runUntilIdle(16)
    expect(canvas.width).toBe(full)
  })

  it('says where the reader is, for the film that takes over in another layout', () => {
    expect(start().film.bookmark).toEqual({ scene: 1, share: 0.5 })
  })

  it('stop() leaves no animation, closes the reels and projector, and later scrolling does nothing', () => {
    const { film } = start()
    runFor(500, 100)
    const projector = projectorOf()
    const drawsBefore = projector.draw.mock.calls.length
    const loadsBefore = SHOTS.map((shot) => reelOf(shot).load.mock.calls.length)

    film.stop()
    expect(queue).toHaveLength(0)
    for (const shot of SHOTS) expect(reelOf(shot).close).toHaveBeenCalledTimes(1)
    expect(projector.close).toHaveBeenCalledTimes(1)
    expect(root.classList.contains('is-playing')).toBe(false)

    window.scrollY = 1500
    window.dispatchEvent(new Event('scroll'))
    window.dispatchEvent(new Event('pointermove'))
    runFor(1000, 100)
    expect(queue).toHaveLength(0)
    expect(projector.draw.mock.calls.length).toBe(drawsBefore)
    expect(SHOTS.map((shot) => reelOf(shot).load.mock.calls.length)).toEqual(loadsBefore)
  })
})
