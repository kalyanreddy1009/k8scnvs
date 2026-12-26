// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { Quality } from './quality'

const FULL_PACE = 16.7
const SLOW_STEP = 40
const SCREEN_PACE = 33

/** Takes `count` steps of the same length and returns what each one said. */
function run(quality: Quality, count: number, milliseconds: number, drawn = true): boolean[] {
  return Array.from({ length: count }, () => quality.step(milliseconds, drawn))
}

describe('Quality', () => {
  it('leaves the quality alone while every step takes 16.7 ms', () => {
    const quality = new Quality()
    const changes = run(quality, 60, FULL_PACE)
    expect(changes.some(Boolean)).toBe(false)
    expect(quality.value).toBe(1)
  })

  it('keeps every pixel on a fast screen that shows fifty pictures a second', () => {
    const quality = new Quality()
    run(quality, 120, 7, false)
    expect(run(quality, 300, 20)).not.toContain(true)
    expect(quality.value).toBe(1)
  })

  it('uses more of the pixels while the page rests than while it moves', () => {
    const quality = new Quality()
    expect(quality.atRest).toBe(1)
    run(quality, 20, SLOW_STEP)
    run(quality, 23, FULL_PACE)
    expect(quality.value).toBe(0.75)
    expect(quality.atRest).toBe(1)
    run(quality, 20, SLOW_STEP)
    expect(quality.atRest).toBeCloseTo(0.75)
    expect(quality.value).toBeCloseTo(0.5625)
  })

  it('does not lower the quality for good after one very short step, once normal steps resume', () => {
    const quality = new Quality()
    run(quality, 1, 5)
    run(quality, 200, FULL_PACE)
    expect(quality.value).toBe(1)
  })

  it('tries fewer pixels once on a screen that always runs at 33 ms, as in power saving, and takes them back', () => {
    const quality = new Quality()
    const changes = run(quality, 300, SCREEN_PACE)
    expect(changes.filter(Boolean)).toHaveLength(2)
    expect(quality.value).toBe(1)
  })

  it('lowers the quality on a computer that is slow from its very first step', () => {
    const quality = new Quality()
    run(quality, 20, SLOW_STEP)
    expect(quality.value).toBe(0.75)
    run(quality, 23, 28)
    expect(quality.value).toBe(0.75)
  })

  it('gives the pixels back after a long calm run, and waits twice as long before the next time', () => {
    const quality = new Quality()
    run(quality, 20, SLOW_STEP)
    run(quality, 23, FULL_PACE)
    expect(run(quality, 599, FULL_PACE)).not.toContain(true)
    expect(quality.step(FULL_PACE, true)).toBe(true)
    expect(quality.value).toBe(1)

    run(quality, 20, SLOW_STEP)
    run(quality, 23, FULL_PACE)
    expect(run(quality, 1199, FULL_PACE)).not.toContain(true)
    expect(quality.step(FULL_PACE, true)).toBe(true)
    expect(quality.value).toBe(1)
  })

  it('lowers the quality to 0.75 when drawn steps take 40 ms but undrawn steps take 16.7 ms', () => {
    const quality = new Quality()
    run(quality, 120, FULL_PACE, false)
    expect(run(quality, 19, SLOW_STEP)).not.toContain(true)
    expect(quality.value).toBe(1)
    expect(quality.step(SLOW_STEP, true)).toBe(true)
    expect(quality.value).toBe(0.75)
  })

  it('stays lowered once the steps are shorter again, goes down to 0.5 at most, and never below', () => {
    const quality = new Quality()
    run(quality, 120, FULL_PACE, false)
    // Lower to 0.75, then the steps get short, so the trial is kept.
    run(quality, 20, SLOW_STEP)
    expect(quality.value).toBe(0.75)
    expect(run(quality, 23, FULL_PACE)).not.toContain(true)
    expect(quality.value).toBe(0.75)

    // Lower again, to about 0.56, and keep it because the steps got short.
    expect(run(quality, 20, SLOW_STEP).at(-1)).toBe(true)
    expect(quality.value).toBeCloseTo(0.5625, 6)
    run(quality, 23, FULL_PACE)
    expect(quality.value).toBeCloseTo(0.5625, 6)

    // The lowest step is 0.5, and nothing goes below it however slow the steps are.
    expect(run(quality, 20, SLOW_STEP).at(-1)).toBe(true)
    expect(quality.value).toBe(0.5)
    run(quality, 23, FULL_PACE)
    expect(quality.value).toBe(0.5)
    const changes = run(quality, 60, SLOW_STEP)
    expect(changes.some(Boolean)).toBe(false)
    expect(quality.value).toBe(0.5)
  })

  it('takes the quality back when fewer pixels do not make the steps shorter, and does not lower it again at that pace', () => {
    const quality = new Quality()
    run(quality, 120, FULL_PACE, false)
    run(quality, 20, SLOW_STEP)
    expect(quality.value).toBe(0.75)
    // The trial is judged after the settling steps and the twenty that follow them.
    const judged = run(quality, 23, SLOW_STEP)
    expect(judged.at(-1)).toBe(true)
    expect(judged.slice(0, -1)).not.toContain(true)
    expect(quality.value).toBe(1)

    const later = run(quality, 100, SLOW_STEP)
    expect(later.some(Boolean)).toBe(false)
    expect(quality.value).toBe(1)
  })

  it('ignores steps longer than 250 ms, without counting them as slow', () => {
    const quality = new Quality()
    run(quality, 120, FULL_PACE, false)
    run(quality, 19, SLOW_STEP)
    expect(run(quality, 50, 300)).not.toContain(true)
    expect(quality.value).toBe(1)
    expect(quality.step(SLOW_STEP, true)).toBe(true)
    expect(quality.value).toBe(0.75)
  })
})
