// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { storyTime, textOpacity } from './storyTime'

const beats = [{ rest: 0, time: 0 }, { rest: 1000, time: 0.4 }, { rest: 3000, time: 1 }]

describe('storyTime', () => {
  it('stays on the first moment above the first passage and on the last below the last', () => {
    expect(storyTime(beats, -500)).toBe(0)
    expect(storyTime(beats, 9000)).toBe(1)
  })

  it('shows the moment of a passage exactly where that passage is read', () => {
    for (const { rest, time } of beats) expect(storyTime(beats, rest)).toBeCloseTo(time)
  })

  it('holds the picture still just before and after a passage', () => {
    expect(storyTime(beats, 900)).toBeCloseTo(0.4)
    expect(storyTime(beats, 1200)).toBeCloseTo(0.4)
  })

  it('only moves forward while scrolling down', () => {
    let previous = 0
    for (let scroll = 0; scroll <= 3000; scroll += 25) {
      const time = storyTime(beats, scroll)
      expect(time).toBeGreaterThanOrEqual(previous)
      previous = time
    }
  })

  it('answers for a page with no passages', () => {
    expect(storyTime([], 100)).toBe(0)
  })
})

describe('textOpacity', () => {
  it('is full where the text is read, gone half a screen away, and the same in both directions', () => {
    expect(textOpacity(0, 800)).toBe(1)
    expect(textOpacity(200, 800)).toBe(1)
    expect(textOpacity(400, 800)).toBe(0)
    expect(textOpacity(-290, 800)).toBe(textOpacity(290, 800))
  })
})
