// SPDX-License-Identifier: AGPL-3.0-only
import { partWay, poseAt, transformOf, WORDS_TRAVEL } from './poses'
import type { Origin, Place, Pose, Screen } from './poses'
import { cutIntoTiles, TILES } from './tiles'
import { clamp, ease } from './timeline'
import type { Beat } from './timeline'

/** One part of a scene that comes and goes on its own. */
interface Part {
  element: HTMLElement
  origin: Origin
  travel: number
  order: number
  /** A panel of a screenshot. The whole picture takes over from its panels once they have joined. */
  tile: boolean
  /** Has panels, so it is told when they have joined. */
  built: boolean
  place: Place
}

/** The scroll positions of one scene: it starts to come, is there, starts to leave, and is gone. */
export interface Stay {
  comes: number
  there: number
  leaves: number
  gone: number
}

interface Scene extends Stay {
  element: HTMLElement
  stage: HTMLElement
  parts: Part[]
  /** Something to read in front of the film, so the film steps back. */
  pane: boolean
  /** The film plays while the words stay in place, so every movement shows something. */
  plays: boolean
  /** Unknown until the scene is drawn for the first time. */
  shown: boolean | undefined
}

/**
 * Where the reader is, in a way that survives a change of the page: which scene, and how far through it. From 0 to 1
 * the scene is there to be read. From 1 to 2 the reader is on the way to the next one.
 */
export interface Bookmark {
  scene: number
  share: number
}

const NEVER = Number.MAX_SAFE_INTEGER
/** What is still far away, or already passing by, must not catch a click meant for something else. */
const NEAR_FROM = 0.3
const NEAR_UNTIL = 0.4
/** On an ordinary page the words move over the whole picture, also over its brightest part, so it is always dimmed. */
const PLAIN_DIMNESS = 0.7
/**
 * A page that stops less than this, in pixels, after it left a scene goes back to it. One key press or one notch of a
 * wheel moves further, so nobody who goes one step at a time is ever held back.
 */
const BARELY_MOVED = 16
/** Browsers round scroll positions, so this close, in pixels, is there. */
const THERE = 2
/** On an ordinary page, the share of the screen the page moves while a shot plays under words that stay in place. */
const PLAIN_HOLD = 0.5

/** The film steps back while the first parts arrive, not before there is something to see in front of it. */
const COVER_FROM = 0.18
const COVER_UNTIL = 0.7

const lengthOf = (style: CSSStyleDeclaration, name: string) => Number.parseFloat(style.getPropertyValue(name)) || 0

/** How far a scene has come and how far it has left, both from 0 to 1. */
export function progressOf({ comes, there, leaves, gone }: Stay, place: number): { entered: number; left: number } {
  return {
    entered: there <= comes ? 1 : clamp((place - comes) / (there - comes)),
    left: gone === NEVER ? 0 : clamp((place - leaves) / (gone - leaves)),
  }
}

const isThere = ({ there, leaves }: Stay, scroll: number) => scroll >= there - THERE && scroll <= leaves + THERE

/** The moments of the film a scene shows, and the scroll positions they belong to. */
export function beatsOf({ there, leaves }: Stay, shot: string, time: string): Beat[] {
  const [start = 0, end] = time.split(' ').map(Number)
  if (end === undefined) return [{ rest: there, until: leaves, shot, time: start, still: true }]
  // Two moments: the shot plays while the words stay in place.
  return [{ rest: there, shot, time: start, still: false, plays: true }, { rest: Math.max(there + 1, leaves), shot, time: end, still: true }]
}

/** How far the film steps back, from 0 to 1, because panes cover this much of the screen. */
export function coveredShare(panes: readonly { top: number; bottom: number }[], scroll: number, screen: number): number {
  const covered = panes.reduce((sum, { top, bottom }) => sum + Math.max(0, Math.min(bottom, scroll + screen) - Math.max(top, scroll)), 0)
  return ease(clamp((covered / screen - 0.08) / 0.3))
}

/**
 * Turns the page into scenes that take turns on one screen. Each stays where it is while its parts come from
 * different sides, are read, and pass by. Scrolling only moves the time. When the content of a scene does not fit
 * on the screen, the page stays an ordinary one that scrolls in front of the film.
 */
export class Flow {
  readonly #root: HTMLElement
  readonly #scenes: Scene[]
  readonly #listeners = new AbortController()
  #tiles: HTMLElement[] = []
  #screen: Screen = { width: 0, height: 0 }
  #flowing = false
  #rearranged = false
  #mark: Bookmark | undefined
  #place = Number.NaN
  #scroll = Number.NaN
  #covered = 0
  /** What had the focus when the reader went to another window. */
  #left: EventTarget | null = null
  /** Where the selected text began at the last look. */
  #anchor: { node: Node; offset: number } | undefined
  /** The scene that stands ready to leave, and where. */
  #ready: { scene: Scene; place: number } | undefined

  constructor(root: HTMLElement, mark?: Bookmark) {
    this.#root = root
    this.#mark = mark
    this.#scenes = [...root.querySelectorAll<HTMLElement>('.scene')].map((element, index, all) => {
      // Scenes leave past the reader, so the one before is always in front of the one after.
      element.style.zIndex = String(all.length - index)
      const stage = element.querySelector<HTMLElement>('.scene-stage') ?? element
      return {
        element, stage, parts: this.#partsOf(stage), pane: element.classList.contains('pane'),
        plays: element.dataset.time?.includes(' ') ?? false,
        comes: 0, there: 0, leaves: 0, gone: 0, shown: undefined,
      }
    })
    // Someone who moves through the links with the keyboard is taken to the scene the link is in.
    root.addEventListener('focusin', ({ target }) => {
      const returned = target === this.#left
      this.#left = null
      // A window that comes back gives the focus to what had it before. The reader has not moved.
      if (!returned && target instanceof HTMLElement && target.matches(':focus-visible')) requestAnimationFrame(() => this.#bring(target))
    }, { signal: this.#listeners.signal })
    window.addEventListener('blur', () => {
      this.#left = document.activeElement
    }, { signal: this.#listeners.signal })
    // A link may lead to the scene that is there already. That is no movement away from it.
    document.addEventListener('click', ({ target }) => {
      if (target instanceof Element && target.closest('a[href^="#"]')) this.#ready = undefined
    }, { capture: true, signal: this.#listeners.signal })
    document.addEventListener('selectionchange', () => this.#followSearch(), { signal: this.#listeners.signal })
  }

  get bookmark(): Bookmark | undefined {
    return this.#mark
  }

  /** True when the last measurement gave the scenes other places, and took the reader along. */
  get rearranged(): boolean {
    return this.#rearranged
  }

  /** True when the scenes have been measured for a screen of this size. */
  measured(width: number, height: number): boolean {
    return width === this.#screen.width && height === this.#screen.height
  }

  /** Works out where everything is. Called again whenever the page or the screen changes size. */
  measure(width: number, height: number): Beat[] {
    const resized = !this.measured(width, height)
    const flowed = this.#flowing
    this.#screen = { width, height }
    this.#place = Number.NaN
    this.#root.classList.add('is-flowing')
    this.#flowing = this.#scenes.every(({ stage }) => fits(stage, height))
    if (!this.#flowing) {
      this.#root.classList.remove('is-flowing')
      this.#settle()
    }
    this.#scenes.forEach((scene, index) => {
      Object.assign(scene, this.#flowing ? this.#stayOf(scene, index) : this.#plainStay(scene))
      if (this.#flowing) for (const part of scene.parts) part.place = placeOf(part.element, scene.stage, this.#screen)
    })
    this.#rearranged = resized || flowed !== this.#flowing
    if (this.#rearranged) {
      this.#ready = undefined
      this.#returnToMark()
    }
    return this.#scenes.flatMap((scene) => beatsOf(scene, scene.element.dataset.shot ?? '', scene.element.dataset.time ?? '0'))
  }

  /** How much darker the film has to be behind the words, from 0 to 1. */
  get dimness(): number {
    return this.#flowing ? this.#covered : Math.max(PLAIN_DIMNESS, this.#covered)
  }

  /** Puts every part where it belongs at this moment. Returns how far the film has to step back, from 0 to 1. */
  show(place: number, scroll: number): number {
    if (place === this.#place && scroll === this.#scroll) return this.#covered
    this.#place = place
    this.#scroll = scroll
    this.#mark = this.#markAt(scroll)
    if (this.#ready && !isThere(this.#ready.scene, scroll)) this.#ready = undefined
    this.#covered = this.#flowing ? this.#pose(place, scroll) : this.#coveredByPage(scroll)
    return this.#covered
  }

  /**
   * Halfway between two scenes there is nothing to read. Says where a page that stops there should go: on to the scene
   * ahead, or back to the one it has barely left. Undefined when a scene is there, unless the reader has moved away from
   * where it stood ready.
   */
  restNear(scroll: number, direction: number): number | undefined {
    if (!this.#flowing) return undefined
    const index = this.#sceneAt(scroll)
    const [before, after] = [this.#scenes[index], this.#scenes[index + 1]]
    if (!before) return undefined
    if (scroll <= before.leaves + THERE) return this.#turnedBack(index, scroll)
    if (!after) return undefined
    const up = direction < 0
    const goesOn = (up ? after.there - scroll : scroll - before.leaves) > BARELY_MOVED
    return goesOn === up ? before.leaves : after.there
  }

  /**
   * Lets the scene that is there stand ready: returns the place from which it leaves with the very next movement, in the
   * direction the reader is going. Nothing on the screen changes on the way to that place. Undefined when something
   * would, or between two scenes.
   */
  standReady(scroll: number, direction: number): number | undefined {
    const index = this.#sceneAt(scroll)
    const scene = this.#flowing ? this.#scenes[index] : undefined
    if (!scene || scene.plays || scroll > scene.leaves + THERE) return undefined
    const edge = Math.min(BARELY_MOVED, (scene.leaves - scene.there) / 2)
    // The page itself begins at the first scene and ends at the last one.
    const place = direction < 0
      ? scene.there + (index === 0 ? 0 : edge)
      : scene.leaves - (index === this.#scenes.length - 1 ? 0 : edge)
    this.#ready = { scene, place }
    return place
  }

  /** The last scene that is there, or has been, at this place. */
  #sceneAt(scroll: number): number {
    const next = this.#scenes.findIndex(({ there }) => there > scroll + THERE)
    return (next === -1 ? this.#scenes.length : next) - 1
  }

  /** A scene stands ready on the side the reader is going to. Going the other way is a movement too, and leads on. */
  #turnedBack(index: number, scroll: number): number | undefined {
    if (!this.#ready || this.#ready.scene !== this.#scenes[index]) return undefined
    // As far as it takes to go on: out of the scene, and then past where it would come back.
    if (Math.abs(scroll - this.#ready.place) <= 2 * BARELY_MOVED) return undefined
    return scroll < this.#ready.place ? this.#scenes[index - 1]?.leaves : this.#scenes[index + 1]?.there
  }

  stop(): void {
    this.#listeners.abort()
    this.#flowing = false
    this.#root.classList.remove('is-flowing')
    this.#settle()
    for (const tile of this.#tiles) tile.remove()
    this.#tiles = []
    for (const { element } of this.#scenes) element.style.removeProperty('z-index')
  }

  #partsOf(stage: HTMLElement): Part[] {
    const place = { x: 0, y: 0 }
    return [...stage.querySelectorAll<HTMLElement>('[data-from]')].flatMap((element, order) => {
      const picture = element.querySelector<HTMLImageElement>('[data-tiles]')
      const panels = TILES[picture?.dataset.tiles ?? ''] ?? []
      const travel = element.matches('.glass') ? 1 : WORDS_TRAVEL
      const own: Part = { element, origin: element.dataset.from as Origin, order, travel, tile: false, built: panels.length > 0, place }
      if (!picture) return [own]
      const tiles = cutIntoTiles(picture, panels)
      picture.after(...tiles)
      this.#tiles.push(...tiles)
      return [own, ...tiles.map((tile, index): Part => (
        { element: tile, origin: panels[index]!.from, order: index, travel: 1, tile: true, built: false, place }
      ))]
    })
  }

  #pose(place: number, scroll: number): number {
    let covered = 0
    for (const scene of this.#scenes) {
      const { entered, left } = progressOf(scene, place)
      const shown = place >= scene.comes && entered > 0 && left < 1
      if (shown || scene.shown !== false) poseParts(scene, shown ? entered : 0, left, this.#screen)
      if (shown !== scene.shown) scene.element.classList.toggle('is-shown', shown)
      scene.element.classList.toggle('is-near', shown && entered > NEAR_FROM && left < NEAR_UNTIL)
      scene.shown = shown
      if (!shown) continue
      // The page may already be further than the movement. The scene waits for it in the middle of the screen.
      const waits = scroll < scene.comes ? scroll - scene.comes : Math.max(0, scroll - scene.gone)
      scene.stage.style.translate = waits ? `0 ${waits.toFixed(1)}px` : ''
      if (scene.pane) covered = Math.max(covered, ease(clamp((entered - COVER_FROM) / (COVER_UNTIL - COVER_FROM))) * (1 - ease(left)))
    }
    return covered
  }

  #stayOf({ element }: Scene, index: number): Stay {
    const style = getComputedStyle(element)
    const unit = this.#screen.height / 100
    const comes = element.getBoundingClientRect().top + window.scrollY
    const there = comes + lengthOf(style, '--in') * unit
    const leaves = there + lengthOf(style, '--hold') * unit
    // The last scene stays, and the page ends below it.
    return { comes, there, leaves, gone: index === this.#scenes.length - 1 ? NEVER : leaves + lengthOf(style, '--out') * unit }
  }

  /** On an ordinary page a scene is read when its middle is in the middle of the screen. */
  #plainStay({ element, plays }: Scene): Stay {
    const box = element.getBoundingClientRect()
    const middle = Math.max(0, box.top + window.scrollY + (box.height - this.#screen.height) / 2)
    const half = plays ? (this.#screen.height * PLAIN_HOLD) / 2 : 0
    return { comes: middle - half, there: middle - half, leaves: middle + half, gone: middle + half }
  }

  #coveredByPage(scroll: number): number {
    const panes = this.#scenes.filter(({ pane }) => pane).map(({ element }) => {
      const { top, bottom } = element.getBoundingClientRect()
      return { top: top + scroll, bottom: bottom + scroll }
    })
    return coveredShare(panes, scroll, this.#screen.height)
  }

  #markAt(scroll: number): Bookmark | undefined {
    const next = this.#scenes.findIndex(({ there }) => there > scroll)
    const scene = Math.max(0, (next === -1 ? this.#scenes.length : next) - 1)
    const here = this.#scenes[scene]
    if (!here) return undefined
    if (scroll <= 0) return { scene, share: 0 }
    const { there, leaves } = here
    if (scroll > leaves) return { scene, share: 1 + clamp((scroll - leaves) / (this.#endOf(scene) - leaves)) }
    return { scene, share: leaves > there ? clamp((scroll - there) / (leaves - there)) : 0.5 }
  }

  /** Where the next scene is there. Below the last one the page ends, so that counts as one screen. */
  #endOf(scene: number): number {
    return this.#scenes[scene + 1]?.there ?? this.#scenes[scene]!.leaves + this.#screen.height
  }

  /** A page of another size has its scenes elsewhere. The reader stays with the one they were at. */
  #returnToMark(): void {
    const here = this.#mark && this.#scenes[this.#mark.scene]
    if (!this.#mark || !here) return
    window.scrollTo({ top: this.#topOf(this.#mark, here), behavior: 'instant' })
  }

  #topOf({ scene, share }: Bookmark, { there, leaves }: Stay): number {
    if (share <= 1) return there + share * (leaves - there)
    const end = this.#endOf(scene)
    // Between two scenes that take turns there is nothing to read, so the closer one is the place to be.
    if (this.#flowing && scene < this.#scenes.length - 1) return share > 1.5 ? end : leaves
    return leaves + (share - 1) * (end - leaves)
  }

  /** Takes every movement back, so the page is an ordinary one again. */
  #settle(): void {
    for (const scene of this.#scenes) {
      scene.shown = undefined
      scene.element.classList.remove('is-shown', 'is-near')
      scene.stage.style.removeProperty('translate')
      for (const { element } of scene.parts) {
        element.classList.remove('is-built')
        for (const property of ['transform', 'opacity']) element.style.removeProperty(property)
      }
    }
  }

  /**
   * Finding a word in the page selects it, also in a scene that is not there. A selection that the reader makes with
   * the mouse starts out empty and grows from there, so it never moves the page.
   */
  #followSearch(): void {
    const selection = document.getSelection()
    const before = this.#anchor
    const node = selection?.anchorNode
    this.#anchor = node ? { node, offset: selection.anchorOffset } : undefined
    const grew = before?.node === node && before?.offset === selection?.anchorOffset
    if (node && !grew && !selection.isCollapsed) this.#bring(node)
  }

  #bring(element: Node): void {
    const scene = this.#flowing ? this.#scenes.find((candidate) => candidate.element.contains(element)) : undefined
    if (!scene || (window.scrollY >= scene.there && window.scrollY <= scene.leaves)) return
    window.scrollTo({ top: (scene.there + scene.leaves) / 2, behavior: 'instant' })
  }
}

function poseParts({ parts }: Scene, entered: number, left: number, screen: Screen): void {
  const joined = entered >= 1
  for (const { element, origin, travel, order, tile, built, place } of parts) {
    // The tiles sit inside their window, which leaves as one piece.
    const pose: Pose = poseAt(origin, travel, partWay(entered, order), tile ? 0 : left)
    element.style.transform = transformOf(pose, place, screen)
    element.style.opacity = tile && joined ? '0' : pose.opacity.toFixed(3)
    if (built) element.classList.toggle('is-built', joined)
  }
}

/** Whether the content of a stage fits on the screen. Offsets are not affected by where the parts are at the moment. */
function fits(stage: HTMLElement, height: number): boolean {
  const { paddingTop, paddingBottom } = getComputedStyle(stage)
  const top = Number.parseFloat(paddingTop) || 0
  const bottom = height - (Number.parseFloat(paddingBottom) || 0)
  return [...stage.children].every((child) => {
    if (!(child instanceof HTMLElement) || child.offsetHeight === 0) return true
    return child.offsetTop >= top - 1 && child.offsetTop + child.offsetHeight <= bottom + 1
  })
}

/** Where the middle of a part is, seen from the middle of the screen. */
function placeOf(element: HTMLElement, stage: HTMLElement, { width, height }: Screen): Place {
  let x = (element.offsetWidth - width) / 2
  let y = (element.offsetHeight - height) / 2
  for (let box: HTMLElement | null = element; box && box !== stage; box = box.offsetParent as HTMLElement | null) {
    x += box.offsetLeft
    y += box.offsetTop
  }
  return { x, y }
}
