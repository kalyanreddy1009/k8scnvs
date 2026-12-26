// SPDX-License-Identifier: AGPL-3.0-only

/** Longer than this is a tab that was in the background, not a slow picture. */
const LONGEST_FRAME_MS = 250
/** The shortest step among this many is how fast the screen itself runs. */
const PACE_STEPS = 120
/** A computer that is slow from its first step never shows its screen's pace, so no screen counts as slower than this. */
const COMMON_PACE_MS = 1000 / 60
/** Steps this short are smooth on any screen. A faster screen is no reason to show a less sharp picture. */
const SMOOTH_MS = 1000 / 75
/** This many slow steps in a row make the picture smaller. */
const SLOW_STEPS = 20
const SLOW_BY = 1.6
const SMALLER = 0.75
const SMALLEST = 0.5
/** Fewer pixels must make the steps at least this much shorter to be worth it. */
const WORTH_IT = 0.9
/** The first steps after a change include making the new canvas. */
const SETTLING_STEPS = 3
/** After this many steps without a slow one, an earlier decision is looked at again. The wait doubles every time. */
const CALM_STEPS = 600

const average = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length

/**
 * Decides how many pixels the film is drawn with. Slow steps can come from a weak graphics card, but also
 * from a phone that saves power or a slower second screen. So fewer pixels are an experiment: when they do
 * not make the steps shorter, they are taken back and the slower pace counts as normal. Neither decision is
 * for good, because downloads and decoding also slow the first seconds down.
 */
export class Quality {
  /** The share of the screen's own pixels, across and down. */
  value = 1
  #recent: number[] = []
  #slow: number[] = []
  #normal = 0
  #calm = 0
  #wait = CALM_STEPS
  #trial: { before: number; previous: number; steps: number[] } | undefined

  /** The share while the page rests. There is more time for each picture then, and more time to look at it. */
  get atRest(): number {
    return Math.min(1, this.value / SMALLER)
  }

  /**
   * Takes the time between two steps of the animation, and whether something was drawn in between.
   * Returns true when the canvas should change size.
   */
  step(milliseconds: number, drawn: boolean): boolean {
    if (milliseconds <= 0 || milliseconds > LONGEST_FRAME_MS) return false
    this.#recent = [...this.#recent.slice(1 - PACE_STEPS), milliseconds]
    // A step without a drawing says how fast the screen is, not how fast the graphics card is.
    if (!drawn) return false
    return this.#trial ? this.#judge(this.#trial, milliseconds) : this.#watch(milliseconds)
  }

  #watch(milliseconds: number): boolean {
    const pace = Math.max(this.#normal, SMOOTH_MS, Math.min(COMMON_PACE_MS, ...this.#recent))
    if (milliseconds <= pace * SLOW_BY) {
      this.#slow = []
      return this.#reconsider()
    }
    this.#calm = 0
    this.#slow = [...this.#slow, milliseconds]
    if (this.#slow.length < SLOW_STEPS || this.value <= SMALLEST) return false
    this.#trial = { before: average(this.#slow), previous: this.value, steps: [] }
    this.#slow = []
    this.value = Math.max(SMALLEST, this.value * SMALLER)
    return true
  }

  /** Takes back one step of an earlier decision after a long calm run. */
  #reconsider(): boolean {
    this.#calm += 1
    if (this.#calm < this.#wait || (this.value === 1 && this.#normal === 0)) return false
    this.#calm = 0
    this.#wait *= 2
    this.#normal = 0
    if (this.value === 1) return false
    this.value = Math.min(1, this.value / SMALLER)
    return true
  }

  #judge(trial: { before: number; previous: number; steps: number[] }, milliseconds: number): boolean {
    trial.steps.push(milliseconds)
    if (trial.steps.length < SETTLING_STEPS + SLOW_STEPS) return false
    this.#trial = undefined
    const after = average(trial.steps.slice(SETTLING_STEPS))
    if (after <= trial.before * WORTH_IT) return false
    this.#normal = after
    this.value = trial.previous
    return true
  }
}
