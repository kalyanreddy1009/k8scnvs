// SPDX-License-Identifier: AGPL-3.0-only

/** About how long the page takes to catch up with the scroll position. */
const RESPONSE_SECONDS = 0.62
/** Closer than this, in pixels, and slower than this, in pixels a second, counts as arrived. */
const NEAR_ENOUGH = 0.4
const SLOW_ENOUGH = 6

/**
 * Follows the scroll position like a weight on a spring that never swings past its target. A mouse wheel moves
 * the page in jumps, and this turns them into one movement. It can be sent somewhere else at any time and keeps
 * its speed, so nothing ever stops short or starts again.
 */
export class Glide {
  value = 0
  readonly #pace: number
  #target = 0
  #speed = 0

  constructor(responseSeconds = RESPONSE_SECONDS) {
    this.#pace = (2 * Math.PI) / responseSeconds
  }

  get resting(): boolean {
    return this.value === this.#target
  }

  aim(target: number): void {
    this.#target = target
  }

  /** Goes there at once, without a movement. */
  jump(value: number): void {
    this.value = value
    this.#speed = 0
  }

  step(seconds: number): void {
    const pace = this.#pace
    const away = this.value - this.#target
    const push = this.#speed + pace * away
    const fading = Math.exp(-pace * seconds)
    this.value = this.#target + (away + push * seconds) * fading
    this.#speed = (this.#speed - pace * push * seconds) * fading
    if (Math.abs(this.value - this.#target) < NEAR_ENOUGH && Math.abs(this.#speed) < SLOW_ENOUGH) this.jump(this.#target)
  }
}
