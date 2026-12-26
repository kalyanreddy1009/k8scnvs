// SPDX-License-Identifier: AGPL-3.0-only
import { coveredShare, fadeWords, measurePage } from './passages'
import type { PageLayout } from './passages'
import { createProjector } from './projector'
import type { Framing, Projector } from './projector'
import { Quality } from './quality'
import { Reel } from './reel'
import { StillLibrary } from './stillLibrary'
import { momentAt, positionAt, settle } from './timeline'
import type { Moment } from './timeline'

/** Keep in step with the same query in welcome.css and welcome/index.html. */
export const TALL_SCREEN = '(max-width: 760px), (max-aspect-ratio: 1/1)'
/** The same numbers are the object-position of the poster in welcome.css. */
const FRAMING: Record<'wide' | 'tall', Framing> = {
  wide: { x: 0.72, y: 0.4, horizon: 0.62 },
  tall: { x: 0.5, y: 0.12, horizon: 0.4 },
}
/** A stage with more pixels than this across gets the large pictures. */
const LARGE_STAGE = 1700
/** How quickly the picture catches up with the page. Higher is tighter. */
const FOLLOW_RATE = 8
/** Close enough to its target, in beats, to stop there. */
const ARRIVED = 0.0008
/** A tab that was in the background must not come back with one enormous step. */
const LONGEST_STEP_SECONDS = 0.1
/** The first step after a pause has nothing to be measured from. */
const FIRST_STEP_MS = 16
/** The first picture comes out of the dark. welcome.css brings in the poster over the same time. */
const ARRIVAL_SECONDS = 2.4
/** A link that jumps further than this, in beats, cuts to the new scene instead of racing through the film. */
const LONGEST_FOLLOW = 1.6
const CUT_SECONDS = 1
/** While only mist and grain move, half the pictures a second are plenty. */
const QUIET_FRAME_MS = 30
/** After this long without a touch the mist and the grain rest too, so an open page does not keep a graphics card busy. */
const IDLE_MS = 20_000
const SHARPEN_PER_SECOND = 2.5
const BLUR_RATE = 7
const WIDEST_CANVAS = 7680

export interface Film {
  stop: () => void
  /** Lets the mist and the grain move, or holds them still. Scrolling always works. */
  setLive: (live: boolean) => void
  /** False when this computer shows the pictures without any movement of their own. */
  readonly canLive: boolean
}

function required<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector)
  if (!element) throw new Error(`The welcome page has no ${selector}.`)
  return element
}

const describe = ({ shot, frame, next }: Moment) =>
  `${shot}:${Math.round(frame)}${next ? ` ${next.shot}:${Math.round(next.frame)}` : ''}`

/**
 * Ties the rendered film to the scroll position.
 * onFail is called when it cannot be shown, after everything here has stopped.
 */
export function startFilm(root: HTMLElement, onFail: () => void): Film | undefined {
  const stage = required<HTMLElement>(root, '.film-stage')
  const canvas = required<HTMLCanvasElement>(root, '.film-stage canvas')
  const tall = window.matchMedia(TALL_SCREEN).matches
  const layout = tall ? 'tall' : 'wide'
  const projector: Projector | undefined = createProjector(canvas, FRAMING[layout], () => fail(new Error('The graphics card stopped.')))
  if (!projector) {
    onFail()
    return undefined
  }
  const folder = `${import.meta.env.BASE_URL}welcome/`
  const size = !tall && stage.clientWidth * window.devicePixelRatio <= LARGE_STAGE ? '-small' : ''
  const reels = new Map<string, Reel>()
  const stills = new StillLibrary(`${folder}still/`, layout, projector.widest, schedule)
  const listeners = new AbortController()
  let page: PageLayout = { beats: [], passages: [], panes: [] }
  let live = projector.live
  let playing = false
  let target = 0
  let shown = 0
  let covered = 0
  let blur = 0
  let sharpness = 0
  let seconds = 0
  const quality = new Quality()
  /** When the last step was. Undefined after a pause, when the time since then says nothing. */
  let previous: number | undefined
  let lastDrawn = 0
  let lastTouched = performance.now()
  let request = 0
  let arrivalStart = 0
  let arrivalSeconds = ARRIVAL_SECONDS

  const lastFrame = (shot: string) => reels.get(shot)?.last

  function measure() {
    page = measurePage(root, stage.clientHeight)
    for (const { shot } of page.beats) {
      if (!reels.has(shot)) reels.set(shot, new Reel(`${folder}${shot}-${layout}${size}.bin`, follow))
    }
    follow()
    if (!playing) shown = target
  }

  /** As many pixels as the screen has, or fewer on a computer that cannot keep up. */
  function fitCanvas() {
    const widest = Math.min(WIDEST_CANVAS, projector!.widest) / Math.max(stage.clientWidth, stage.clientHeight)
    const density = Math.min(window.devicePixelRatio, widest) * quality.value
    const width = Math.round(stage.clientWidth * density)
    const height = Math.round(stage.clientHeight * density)
    if (canvas.width === width && canvas.height === height) return
    canvas.width = width
    canvas.height = height
    projector!.resize(width, height)
    // A new size empties the canvas, so it is drawn on at the very next step.
    lastDrawn = 0
  }

  function follow() {
    if (leaveOutFailedShots()) return
    // Also when nothing but the density changed: the window may have moved to another screen.
    fitCanvas()
    const screen = stage.clientHeight
    fadeWords(page.passages, window.scrollY, screen)
    covered = coveredShare(page.panes, window.scrollY, screen)
    stage.style.setProperty('--covered', covered.toFixed(3))
    target = settle(page.beats, positionAt(page.beats, window.scrollY), lastFrame)
    fetchAround(target)
    wake()
  }

  /** The film goes on without a shot that cannot be loaded, but not without the one it opens with. Returns true when it ended. */
  function leaveOutFailedShots(): boolean {
    const opening = page.beats[0] && reels.get(page.beats[0].shot)
    if (opening?.failure) {
      fail(opening.failure)
      return true
    }
    const beats = page.beats.filter(({ shot }) => !reels.get(shot)?.failure)
    if (beats.length < page.beats.length) {
      page = { ...page, beats }
      // The places in the film are numbered anew.
      shown = positionAt(beats, window.scrollY)
    }
    return false
  }

  function wake() {
    lastTouched = performance.now()
    schedule()
  }

  /** The shots on screen and the next one load. The others free their memory. */
  function fetchAround(position: number) {
    const near = new Set(page.beats.slice(Math.max(0, Math.floor(position) - 1), Math.ceil(position) + 3).map(({ shot }) => shot))
    for (const [shot, reel] of reels) {
      if (near.has(shot)) reel.load()
      else reel.rest()
    }
  }

  function schedule() {
    if (request || listeners.signal.aborted) return
    previous = undefined
    request = requestAnimationFrame(step)
  }

  function step(now: number) {
    request = 0
    const passed = previous === undefined ? undefined : now - previous
    const time = Math.min(LONGEST_STEP_SECONDS, (passed ?? FIRST_STEP_MS) / 1000)
    const drewLast = previous !== undefined && previous === lastDrawn
    previous = now
    if (Math.abs(target - shown) > LONGEST_FOLLOW) cutTo(target, now)
    // Based on elapsed time, so it feels the same on a 60 Hz and a 144 Hz screen.
    shown += (target - shown) * (1 - Math.exp(-FOLLOW_RATE * time))
    if (Math.abs(target - shown) < ARRIVED) shown = target
    blur += (covered - blur) * (1 - Math.exp(-BLUR_RATE * time))
    if (Math.abs(covered - blur) < 0.004) blur = covered
    const drifting = live && now - lastTouched < IDLE_MS
    if (drifting) seconds += time
    const moving = shown !== target || blur !== covered
    if (playing && projector!.live && passed !== undefined && quality.step(passed, drewLast)) fitCanvas()

    // Only while the mist drifts, because then there is another step, and with it another chance to draw.
    const skip = drifting && !moving && now - lastDrawn < QUIET_FRAME_MS
    const changing = !skip && draw(now, time)
    if (listeners.signal.aborted) return
    if (moving || drifting || changing) request = requestAnimationFrame(step)
  }

  function cutTo(position: number, now: number) {
    shown = position
    arrivalStart = now
    arrivalSeconds = CUT_SECONDS
  }

  /** Draws the moment. Returns whether something in it is still changing. */
  function draw(now: number, time: number): boolean {
    const moment = momentAt(page.beats, shown, lastFrame)
    const reel = moment && reels.get(moment.shot)
    if (!moment || !reel) return false
    const pictures = reel.at(moment.frame)
    const next = moment.next && reels.get(moment.next.shot)?.at(moment.next.frame)
    // The reel says when there is something to show.
    if (!pictures) return false
    const resting = shown === target && !moment.next
    const still = resting ? stills.get(page.beats[Math.round(shown)]!, Math.abs(shown - Math.round(shown)) < ARRIVED, canvas.width) : undefined
    sharpness = still ? Math.min(1, sharpness + time * SHARPEN_PER_SECOND) : 0
    const arrival = Math.min(1, (now - arrivalStart) / 1000 / arrivalSeconds)
    projector!.draw({
      first: pictures.first,
      second: next ? next.first : pictures.second,
      mix: next ? moment.dissolve : pictures.mix,
      dissolving: next !== undefined,
      sharp: still,
      sharpness,
      blur,
      arrival,
      seconds,
    })
    lastDrawn = now
    if (!playing) root.classList.add('is-playing')
    playing = true
    root.dataset.moment = describe(moment)
    return arrival < 1 || (still !== undefined && sharpness < 1)
  }

  /** Without the film the page shows its still pictures, one beside each passage. */
  function fail(error: unknown) {
    console.warn('k8scnvs: the film could not load, so still pictures are shown.', error)
    stop()
    onFail()
  }

  function stop() {
    listeners.abort()
    resize.disconnect()
    cancelAnimationFrame(request)
    for (const reel of reels.values()) reel.close()
    stills.close()
    projector!.close()
    root.classList.remove('is-playing')
    delete root.dataset.moment
    for (const { copy } of page.passages) copy.style.removeProperty('opacity')
  }

  const resize = new ResizeObserver(() => {
    measure()
    // This runs after the animation step and before the screen is painted, so an emptied canvas is drawn on right away.
    if (playing && lastDrawn === 0) draw(performance.now(), 0)
  })
  resize.observe(root)
  resize.observe(stage)
  window.addEventListener('scroll', follow, { passive: true, signal: listeners.signal })
  // A window that moves to a sharper screen keeps its size, so the observer above does not notice.
  window.addEventListener('resize', follow, { passive: true, signal: listeners.signal })
  window.addEventListener('pointermove', () => {
    if (live) wake()
  }, { passive: true, signal: listeners.signal })
  measure()
  return {
    stop,
    canLive: projector.live,
    setLive(wanted) {
      live = wanted && projector.live
      wake()
    },
  }
}
