// SPDX-License-Identifier: AGPL-3.0-only
import { readFramePack } from './framePack'
import { FrameStore } from './frameStore'
import { storyTime, textOpacity } from './storyTime'
import type { Beat } from './storyTime'

/** Keep in step with the same query in welcome.css and welcome/index.html. */
const TALL_SCREEN = '(max-width: 760px), (max-aspect-ratio: 1/1)'
/** How quickly the picture catches up with the page. Higher is tighter. */
const FOLLOW_RATE = 9
/** A tab that was in the background must not come back with one enormous step. */
const LONGEST_STEP_SECONDS = 0.1
/** A passage taller than this share of the screen has to be scrolled to be read, so it never fades. */
const TALLEST_FADING_TEXT = 0.8
interface Passage extends Beat {
  copy: HTMLElement
  fades: boolean
}

function required<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector)
  if (!element) throw new Error(`The welcome page has no ${selector}.`)
  return element
}

/**
 * Ties the rendered pictures to the scroll position. Returns a function that stops it.
 * onFail is called when the pictures cannot be shown, after everything here has stopped.
 */
export function startStory(root: HTMLElement, onFail: () => void): () => void {
  const stage = required<HTMLElement>(root, '.story-stage')
  const canvas = required<HTMLCanvasElement>(root, 'canvas')
  const paint = canvas.getContext('2d', { alpha: false })
  if (!paint) {
    onFail()
    return () => {}
  }
  const tallScreen = window.matchMedia(TALL_SCREEN)
  const listeners = new AbortController()
  let download = new AbortController()
  let store: FrameStore | undefined
  let loaded = false
  let lastFrame = 0
  let passages: Passage[] = []
  let target = 0
  let shown = 0
  let previous = 0
  let request = 0

  function measure() {
    const height = stage.clientHeight
    passages = [...root.querySelectorAll<HTMLElement>('.beat')].map((beat) => {
      const copy = required<HTMLElement>(beat, '.beat-copy')
      const box = copy.getBoundingClientRect()
      const line = Number(getComputedStyle(beat).getPropertyValue('--reading-line')) || 0.5
      return {
        copy,
        fades: box.height <= TALLEST_FADING_TEXT * height,
        time: Number(beat.dataset.time),
        rest: box.top + window.scrollY + box.height / 2 - line * height,
      }
    })
    follow()
  }

  function follow() {
    for (const { copy, rest, fades } of passages) {
      copy.style.opacity = fades ? String(textOpacity(window.scrollY - rest, stage.clientHeight)) : '1'
    }
    // Rounded, so the page comes to rest on one sharp picture and never between two.
    target = Math.round(storyTime(passages, window.scrollY) * lastFrame)
    schedule()
  }

  function schedule() {
    if (request) return
    previous = performance.now()
    request = requestAnimationFrame(step)
  }

  function step(now: number) {
    request = 0
    const seconds = Math.min(LONGEST_STEP_SECONDS, Math.max(0, now - previous) / 1000)
    previous = now
    // Based on elapsed time, so it feels the same on a 60 Hz and a 144 Hz screen.
    shown += (target - shown) * (1 - Math.exp(-FOLLOW_RATE * seconds))
    if (Math.abs(target - shown) < 0.04) shown = target
    draw()
    if (store && shown !== target) request = requestAnimationFrame(step)
  }

  function draw() {
    if (!store || !paint) return
    if (loaded && store.isEmpty) {
      fail(new Error('None of the pictures could be read.'))
      return
    }
    store.moveTo(Math.round(shown))
    const index = Math.floor(shown)
    const between = shown - index
    const first = store.get(index)
    const second = between > 0 ? store.get(index + 1) : undefined
    const best = first ?? store.nearest(shown)
    if (!best) return
    paint.globalAlpha = 1
    paint.drawImage(best, 0, 0)
    // Two neighbours mixed by position: slow scrolling stays smooth without more pictures.
    if (first && second) {
      paint.globalAlpha = between
      paint.drawImage(second, 0, 0)
    }
    root.classList.add('is-playing')
  }

  async function load() {
    download.abort()
    download = new AbortController()
    const { signal } = download
    store?.close()
    loaded = false
    // The still picture behind the canvas covers the time until the first new one is here.
    root.classList.remove('is-playing')
    const shape = tallScreen.matches ? 'tall' : 'wide'
    const pictures = new FrameStore(schedule)
    store = pictures
    try {
      const response = await fetch(`${import.meta.env.BASE_URL}welcome/story-${shape}.bin`, { signal })
      if (!response.ok || !response.body) throw new Error(`The story file answered ${response.status}.`)
      await readFramePack(response.body, (header) => {
        lastFrame = header.count - 1
        // One canvas pixel for each picture pixel. welcome.css fits the canvas to the screen.
        canvas.width = header.width
        canvas.height = header.height
        follow()
        shown = target
      }, (index, compressed) => pictures.add(index, compressed))
      if (signal.aborted) return
      loaded = true
      schedule()
    } catch (error) {
      if (!signal.aborted) fail(error)
    }
  }

  /** Without the moving pictures the page shows its still ones, one beside each passage. */
  function fail(error: unknown) {
    console.warn('k8scnvs: the animated story could not load, so still pictures are shown.', error)
    stop()
    onFail()
  }

  function stop() {
    listeners.abort()
    download.abort()
    resize.disconnect()
    cancelAnimationFrame(request)
    store?.close()
    store = undefined
    root.classList.remove('is-playing')
    for (const { copy } of passages) copy.style.removeProperty('opacity')
  }

  const resize = new ResizeObserver(measure)
  resize.observe(root)
  resize.observe(stage)
  window.addEventListener('scroll', follow, { passive: true, signal: listeners.signal })
  tallScreen.addEventListener('change', () => void load(), { signal: listeners.signal })
  void load()
  return stop
}
