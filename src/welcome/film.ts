// SPDX-License-Identifier: AGPL-3.0-only
import { Flow } from './flow'
import type { Bookmark } from './flow'
import { Glide } from './glide'
import { watchHand } from './hand'
import { createProjector } from './projector'
import type { Framing, Projector } from './projector'
import { Quality } from './quality'
import { Reel } from './reel'
import { StillLibrary } from './stillLibrary'
import { momentAt, positionAt, settle } from './timeline'
import type { Beat, Moment } from './timeline'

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
/** A link that jumps further than this, in screens, is not a journey. The new scene comes in from this close instead. */
const LONGEST_GLIDE = 2.5
const GLIDE_AFTER_JUMP = 0.7
/** A finger already moves the page smoothly, so the scenes stay closer to it than to a mouse wheel. */
const TOUCH_RESPONSE_SECONDS = 0.34
/** The page has stopped when it has not moved for this long. */
const STOPPED_MS = 140
/** A scene that has been there for this long after that has been seen, so it stands ready to leave. */
const SEEN_MS = 600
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
  /** Where the reader is, for a film that starts again in another layout. */
  readonly bookmark: Bookmark | undefined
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
export function startFilm(root: HTMLElement, onFail: () => void, mark?: Bookmark): Film | undefined {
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
  const flow = new Flow(root, mark)
  const glide = new Glide(window.matchMedia('(pointer: coarse)').matches ? TOUCH_RESPONSE_SECONDS : undefined)
  let beats: Beat[] = []
  let live = projector.live
  let playing = false
  let placed = false
  let target = 0
  let shown = 0
  let covered = 0
  let blur = 0
  let sharpness = 0
  let seconds = 0
  const quality = new Quality()
  /** When the last step was. Undefined after a pause, when the time since then says nothing. */
  let previous: number | undefined
  let resting = true
  let direction = 1
  let lastScroll = window.scrollY
  let stopping: ReturnType<typeof setTimeout> | undefined
  let lastDrawn = 0
  let lastTouched = performance.now()
  let request = 0
  let arrivalStart = 0
  let arrivalSeconds = ARRIVAL_SECONDS

  const lastFrame = (shot: string) => reels.get(shot)?.last

  function measure() {
    beats = flow.measure(stage.clientWidth, stage.clientHeight)
    // The scenes have only just found their places, so a link to one of them is followed again.
    if (!placed && !mark) document.getElementById(window.location.hash.slice(1))?.scrollIntoView({ behavior: 'instant' })
    for (const { shot } of beats) {
      if (!reels.has(shot)) reels.set(shot, new Reel(`${folder}${shot}-${layout}${size}.bin`, follow))
    }
    follow()
    if (!playing) shown = target
    // Places of another layout say nothing here, so there is no way to glide from them.
    if (flow.rearranged) glide.jump(window.scrollY)
    placed = true
    present()
  }

  /** Moves the scenes to where the glide is, and lets the film step back behind what is being read. */
  function present() {
    covered = flow.show(glide.value, window.scrollY)
    stage.style.setProperty('--dimness', flow.dimness.toFixed(3))
  }

  /** As many pixels as the screen has, or fewer while something moves on a computer that cannot keep up. */
  function fitCanvas() {
    const widest = Math.min(WIDEST_CANVAS, projector!.widest) / Math.max(stage.clientWidth, stage.clientHeight)
    const density = Math.min(window.devicePixelRatio, widest) * (resting ? quality.atRest : quality.value)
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
    const away = window.scrollY - glide.value
    if (placed && Math.abs(away) > LONGEST_GLIDE * stage.clientHeight) {
      glide.jump(window.scrollY - Math.sign(away) * GLIDE_AFTER_JUMP * stage.clientHeight)
    }
    glide.aim(window.scrollY)
    target = settle(beats, positionAt(beats, window.scrollY), lastFrame)
    fetchAround(target)
    wake()
  }

  function onScroll() {
    // Browsers round scroll positions, so less than a pixel is no movement.
    if (Math.abs(window.scrollY - lastScroll) >= 1) direction = Math.sign(window.scrollY - lastScroll)
    lastScroll = window.scrollY
    follow()
    waitForStop()
  }

  function waitForStop() {
    clearTimeout(stopping)
    stopping = setTimeout(finishScene, STOPPED_MS)
  }

  /**
   * A page that stops between two scenes goes on to one of them. Nothing on the screen moves with the page, so only the
   * scrollbar jumps. The scenes glide there from where they are.
   */
  function finishScene() {
    if (isHeld()) return
    const rest = flow.restNear(window.scrollY, direction)
    if (rest === undefined) stopping = setTimeout(standReady, SEEN_MS)
    else jumpTo(rest)
  }

  /**
   * A scene stays for a while, so that someone who scrolls steadily can read it. For someone who has stopped to read it,
   * that would only be a stretch in which nothing answers.
   */
  function standReady() {
    const ready = isHeld() ? undefined : flow.standReady(window.scrollY, direction)
    if (ready !== undefined) jumpTo(ready)
  }

  /** The reader is still going the way they were, also when this jumps back. */
  function jumpTo(top: number) {
    lastScroll = top
    window.scrollTo({ top, behavior: 'instant' })
  }

  /** The film goes on without a shot that cannot be loaded, but not without the one it opens with. Returns true when it ended. */
  function leaveOutFailedShots(): boolean {
    const opening = beats[0] && reels.get(beats[0].shot)
    if (opening?.failure) {
      fail(opening.failure)
      return true
    }
    const loaded = beats.filter(({ shot }) => !reels.get(shot)?.failure)
    if (loaded.length < beats.length) {
      beats = loaded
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
    const near = new Set(beats.slice(Math.max(0, Math.floor(position) - 1), Math.ceil(position) + 3).map(({ shot }) => shot))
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
    if (!glide.resting) glide.step(time)
    // The page can also move under a glide that rests, when a scene is held back by a fast scroll.
    present()
    if (Math.abs(target - shown) > LONGEST_FOLLOW) cutTo(target, now)
    // Based on elapsed time, so it feels the same on a 60 Hz and a 144 Hz screen.
    shown += (target - shown) * (1 - Math.exp(-FOLLOW_RATE * time))
    if (Math.abs(target - shown) < ARRIVED) shown = target
    blur += (covered - blur) * (1 - Math.exp(-BLUR_RATE * time))
    if (Math.abs(covered - blur) < 0.004) blur = covered
    const drifting = live && now - lastTouched < IDLE_MS
    if (drifting) seconds += time
    const moving = shown !== target || blur !== covered || !glide.resting
    const paced = playing && moving && projector!.live && passed !== undefined && quality.step(passed, drewLast)
    if (paced || resting === moving) {
      resting = !moving
      fitCanvas()
    }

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
    const moment = momentAt(beats, shown, lastFrame)
    const reel = moment && reels.get(moment.shot)
    if (!moment || !reel) return false
    const pictures = reel.at(moment.frame)
    const next = moment.next && reels.get(moment.next.shot)?.at(moment.next.frame)
    // The reel says when there is something to show.
    if (!pictures) return false
    const arrived = shown === target && !moment.next
    const still = arrived ? stills.get(beats[Math.round(shown)]!, Math.abs(shown - Math.round(shown)) < ARRIVED, canvas.width) : undefined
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
    clearTimeout(stopping)
    resize.disconnect()
    cancelAnimationFrame(request)
    for (const reel of reels.values()) reel.close()
    stills.close()
    projector!.close()
    root.classList.remove('is-playing')
    delete root.dataset.moment
    flow.stop()
    stage.style.removeProperty('--dimness')
  }

  const resize = new ResizeObserver(() => {
    measure()
    // This runs after the animation step and before the screen is painted, so an emptied canvas is drawn on right away.
    if (playing && lastDrawn === 0) draw(performance.now(), 0)
  })
  resize.observe(root)
  resize.observe(stage)
  // A font that arrives late or larger text changes what fits, but not the size of a scene.
  for (const content of root.querySelectorAll('.scene-stage > *')) resize.observe(content)
  const isHeld = watchHand(waitForStop, listeners.signal)
  window.addEventListener('scroll', onScroll, { passive: true, signal: listeners.signal })
  // A shorter page moves the scroll position. This comes before the scroll event for that, so the reader's place is not
  // read from the new position and the old scenes. A window that only moves to a sharper screen, or a phone that hides
  // its toolbar, leaves the scenes where they are.
  window.addEventListener('resize', () => (flow.measured(stage.clientWidth, stage.clientHeight) ? follow() : measure()), { passive: true, signal: listeners.signal })
  // An answer that opens may need more room than one screen has. The page is an ordinary one then, and shows the answer.
  root.addEventListener('toggle', ({ target }) => {
    measure()
    if (root.classList.contains('is-flowing') || !(target instanceof HTMLDetailsElement) || !target.open) return
    target.scrollIntoView({ block: 'nearest', behavior: 'instant' })
  }, { capture: true, signal: listeners.signal })
  window.addEventListener('pointermove', () => {
    if (live) wake()
  }, { passive: true, signal: listeners.signal })
  measure()
  return {
    stop,
    canLive: projector.live,
    get bookmark() {
      return flow.bookmark
    },
    setLive(wanted) {
      live = wanted && projector.live
      wake()
    },
  }
}
