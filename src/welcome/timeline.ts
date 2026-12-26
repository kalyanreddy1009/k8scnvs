// SPDX-License-Identifier: AGPL-3.0-only

/** A place in the page, and the picture that belongs to it. A film is a list of these, in reading order. */
export interface Beat {
  /** The scroll position at which its words, or its screen, sit where they are easiest to read. */
  rest: number
  /** Which shot of the film to show then. */
  shot: string
  /** The moment of that shot, from 0 to 1. */
  time: number
  /** True when there is a large still of this moment. */
  still?: boolean
}

/** What to show: one picture of one shot, or two shots while one dissolves into the other. */
export interface Moment {
  shot: string
  /** Counted from 0. Between two whole numbers, the picture is a mix of both. */
  frame: number
  next?: { shot: string; frame: number }
  /** How far the next shot has come through, from 0 to 1. */
  dissolve: number
}

/** The last frame number of a shot. Undefined until that shot has started to load. */
export type LastFrame = (shot: string) => number | undefined

/** The share of the way to the next beat during which the picture holds still, so there is time to read. */
const HOLD = 0.14
/** Words are fully visible within the first distance from where they are read, and gone at the second. In screen heights. */
const CLEAR_WITHIN = 0.26
const GONE_AT = 0.46

export const clamp = (value: number) => Math.min(1, Math.max(0, value))
export const ease = (value: number) => value * value * (3 - 2 * value)

/** Where the page is in the film: 0 at the first beat, 1 at the second, and so on. */
export function positionAt(beats: readonly Beat[], scroll: number): number {
  const next = beats.findIndex((beat) => beat.rest > scroll)
  if (next === 0) return 0
  if (next === -1) return Math.max(0, beats.length - 1)
  const from = beats[next - 1]!.rest
  const way = (scroll - from) / (beats[next]!.rest - from)
  return next - 1 + ease(clamp((way - HOLD) / (1 - 2 * HOLD)))
}

function frameOf(beat: Beat, lastFrame: LastFrame): number {
  return Math.round(beat.time * (lastFrame(beat.shot) ?? 0))
}

function around(beats: readonly Beat[], position: number): { from: Beat; to: Beat; way: number } | undefined {
  const index = Math.min(Math.floor(position), beats.length - 2)
  const from = beats[Math.max(0, index)]
  if (!from) return undefined
  return { from, to: beats[Math.max(0, index) + 1] ?? from, way: position - Math.max(0, index) }
}

/** The picture for a position in the film. */
export function momentAt(beats: readonly Beat[], position: number, lastFrame: LastFrame): Moment | undefined {
  const here = around(beats, position)
  if (!here) return undefined
  const { from, to, way } = here
  const first = frameOf(from, lastFrame)
  const second = frameOf(to, lastFrame)
  if (from.shot === to.shot) return { shot: from.shot, frame: first + (second - first) * way, dissolve: 0 }
  if (way <= 0) return { shot: from.shot, frame: first, dissolve: 0 }
  if (way >= 1) return { shot: to.shot, frame: second, dissolve: 0 }
  return { shot: from.shot, frame: first, next: { shot: to.shot, frame: second }, dissolve: way }
}

/** The closest position that shows one whole picture, so the film comes to rest on a sharp one. */
export function settle(beats: readonly Beat[], position: number, lastFrame: LastFrame): number {
  const here = around(beats, position)
  if (!here || here.from.shot !== here.to.shot) return position
  const first = frameOf(here.from, lastFrame)
  const frames = frameOf(here.to, lastFrame) - first
  if (frames === 0) return position
  return position - here.way + Math.round(here.way * frames) / frames
}

/** How visible words are when the page is this far, in pixels, from where they are read. */
export function textOpacity(distance: number, screenHeight: number): number {
  const screens = Math.abs(distance) / screenHeight
  return 1 - ease(clamp((screens - CLEAR_WITHIN) / (GONE_AT - CLEAR_WITHIN)))
}
