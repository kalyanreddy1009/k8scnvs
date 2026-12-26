// SPDX-License-Identifier: AGPL-3.0-only
import { clamp, ease, textOpacity } from './timeline'
import type { Beat } from './timeline'

/** Words taller than this share of the screen have to be scrolled to be read, so they never fade. */
const TALLEST_FADING_TEXT = 0.8

/** Words that belong to a picture, and the scroll positions between which they are easiest to read. */
interface Passage {
  copy: HTMLElement
  from: number
  to: number
  fades: boolean
}

/** A part of the page that is read on its own, in front of the film. In page coordinates. */
interface Pane {
  top: number
  bottom: number
}

/** Where everything in the page is. Measured again whenever the page changes size. */
export interface PageLayout {
  beats: Beat[]
  passages: Passage[]
  panes: Pane[]
}

const pixels = (value: string) => Number.parseFloat(value) || 0

/** The scroll positions at which words that stay in place start and stop doing so. */
function stuckBetween(beat: HTMLElement, copy: HTMLElement, screen: number): [from: number, to: number] {
  const box = beat.getBoundingClientRect()
  const space = getComputedStyle(beat)
  const top = box.top + window.scrollY + pixels(space.paddingTop)
  const bottom = box.bottom + window.scrollY - pixels(space.paddingBottom)
  const style = getComputedStyle(copy)
  // Phones hold the words at the lower edge of the screen, everything else holds them at the top.
  if (style.top === 'auto') {
    const lowest = screen - pixels(style.bottom)
    return [top + copy.offsetHeight - lowest, bottom - lowest]
  }
  return [top - pixels(style.top), bottom - copy.offsetHeight - pixels(style.top)]
}

function readBetween(beat: HTMLElement, copy: HTMLElement, screen: number): [from: number, to: number] {
  if (getComputedStyle(copy).position === 'sticky') return stuckBetween(beat, copy, screen)
  const box = copy.getBoundingClientRect()
  const line = Number(getComputedStyle(beat).getPropertyValue('--reading-line')) || 0.5
  const rest = box.top + window.scrollY + box.height / 2 - line * screen
  return [rest, rest]
}

export function measurePage(root: HTMLElement, screen: number): PageLayout {
  const beats: Beat[] = []
  const passages: Passage[] = []
  for (const beat of root.querySelectorAll<HTMLElement>('[data-shot]')) {
    const copy = beat.querySelector<HTMLElement>('.beat-copy')
    const [from, to] = readBetween(beat, copy ?? beat, screen)
    const { shot = '', time = '0' } = beat.dataset
    // Two moments: the shot plays while the words stay in place.
    const [start = 0, end] = time.split(' ').map(Number)
    beats.push({ rest: from, shot, time: start, still: end === undefined })
    if (end !== undefined) beats.push({ rest: Math.max(from + 1, to), shot, time: end, still: true })
    if (copy) passages.push({ copy, from, to: Math.max(from, to), fades: copy.offsetHeight <= TALLEST_FADING_TEXT * screen })
  }
  const panes = [...root.querySelectorAll<HTMLElement>('.pane')].map((pane) => {
    const box = pane.getBoundingClientRect()
    return { top: box.top + window.scrollY, bottom: box.bottom + window.scrollY }
  })
  return { beats, passages, panes }
}

export function fadeWords(passages: readonly Passage[], scroll: number, screen: number): void {
  for (const { copy, from, to, fades } of passages) {
    const distance = Math.max(from - scroll, scroll - to, 0)
    copy.style.opacity = fades ? String(textOpacity(distance, screen)) : '1'
  }
}

/** How far the film steps back, from 0 to 1, because a pane covers it. */
export function coveredShare(panes: readonly Pane[], scroll: number, screen: number): number {
  const covered = panes.reduce((sum, { top, bottom }) => {
    return sum + Math.max(0, Math.min(bottom, scroll + screen) - Math.max(top, scroll))
  }, 0)
  return ease(clamp((covered / screen - 0.08) / 0.3))
}
