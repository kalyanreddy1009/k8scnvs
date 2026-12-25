// SPDX-License-Identifier: AGPL-3.0-only

/** A passage of text, and the moment of the story it describes. */
export interface Beat {
  /** The scroll position at which the text sits where it is easiest to read. */
  rest: number
  /** The moment to show then, from 0 to 1. */
  time: number
}

/** The share of the way to the next passage during which the picture holds still, so there is time to read. */
const HOLD = 0.14
/** The text is fully visible within the first distance from its resting place, and gone at the second. In screen heights. */
const CLEAR_WITHIN = 0.26
const GONE_AT = 0.46

const clamp = (value: number) => Math.min(1, Math.max(0, value))
const ease = (value: number) => value * value * (3 - 2 * value)

/** The moment of the story for a scroll position. The beats are in reading order. */
export function storyTime(beats: readonly Beat[], scroll: number): number {
  const next = beats.findIndex((beat) => beat.rest > scroll)
  if (next === 0) return beats[0]!.time
  if (next === -1) return beats.at(-1)?.time ?? 0
  const from = beats[next - 1]!
  const to = beats[next]!
  const way = (scroll - from.rest) / (to.rest - from.rest)
  return from.time + (to.time - from.time) * ease(clamp((way - HOLD) / (1 - 2 * HOLD)))
}

/** How visible a passage is when the page is this far, in pixels, from its resting place. */
export function textOpacity(distance: number, screenHeight: number): number {
  const screens = Math.abs(distance) / screenHeight
  return 1 - ease(clamp((screens - CLEAR_WITHIN) / (GONE_AT - CLEAR_WITHIN)))
}
