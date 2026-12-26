// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { momentAt, positionAt, settle } from './timeline'

const beats = [
  { rest: 0, shot: 'journey', time: 0 },
  { rest: 1000, shot: 'journey', time: 0.4 },
  { rest: 3000, shot: 'journey', time: 1 },
  { rest: 4000, shot: 'helm', time: 0 },
  { rest: 5000, shot: 'helm', time: 1 },
]
const lastFrame = (shot: string) => ({ journey: 100, helm: 20 })[shot]

describe('positionAt', () => {
  it('stays on the first beat above it and on the last below it', () => {
    expect(positionAt(beats, -500)).toBe(0)
    expect(positionAt(beats, 9000)).toBe(4)
  })

  it('is at a beat exactly where that beat is read, and holds still around it', () => {
    beats.forEach(({ rest }, index) => expect(positionAt(beats, rest)).toBeCloseTo(index))
    expect(positionAt(beats, 900)).toBeCloseTo(1)
    expect(positionAt(beats, 1200)).toBeCloseTo(1)
  })

  it('answers every step while a shot plays under words that stay', () => {
    const playing = [{ rest: 0, shot: 'helm', time: 0, plays: true }, { rest: 1000, shot: 'helm', time: 1 }]
    for (const scroll of [0, 100, 500, 900, 1000]) expect(positionAt(playing, scroll)).toBeCloseTo(scroll / 1000)
  })

  it('holds still from where the words arrive to where they leave, and moves right after that', () => {
    const staying = [{ rest: 0, until: 400, shot: 'journey', time: 0 }, { rest: 1400, until: 1800, shot: 'journey', time: 1 }]
    for (const scroll of [0, 200, 400]) expect(positionAt(staying, scroll)).toBe(0)
    expect(positionAt(staying, 500)).toBeGreaterThan(0.02)
    for (const scroll of [1400, 1600, 1800]) expect(positionAt(staying, scroll)).toBe(1)
  })

  it('only moves forward while scrolling down', () => {
    let previous = 0
    for (let scroll = 0; scroll <= 5000; scroll += 25) {
      const position = positionAt(beats, scroll)
      expect(position).toBeGreaterThanOrEqual(previous)
      previous = position
    }
  })

  it('answers for a page with no beats', () => {
    expect(positionAt([], 100)).toBe(0)
    expect(momentAt([], 0, lastFrame)).toBeUndefined()
  })
})

describe('momentAt', () => {
  it('moves through one shot', () => {
    expect(momentAt(beats, 0, lastFrame)).toEqual({ shot: 'journey', frame: 0, dissolve: 0 })
    expect(momentAt(beats, 0.5, lastFrame)).toEqual({ shot: 'journey', frame: 20, dissolve: 0 })
    expect(momentAt(beats, 2, lastFrame)).toEqual({ shot: 'journey', frame: 100, dissolve: 0 })
  })

  it('dissolves the end of one shot into the start of the next', () => {
    expect(momentAt(beats, 2.25, lastFrame)).toEqual({
      shot: 'journey', frame: 100, next: { shot: 'helm', frame: 0 }, dissolve: 0.25,
    })
    expect(momentAt(beats, 3, lastFrame)).toEqual({ shot: 'helm', frame: 0, dissolve: 0 })
  })

  it('ends on the last picture', () => {
    expect(momentAt(beats, 4, lastFrame)).toEqual({ shot: 'helm', frame: 20, dissolve: 0 })
  })

  it('shows the first picture of a shot that has not started to load', () => {
    expect(momentAt(beats, 2, () => undefined)).toEqual({ shot: 'journey', frame: 0, dissolve: 0 })
  })
})

describe('settle', () => {
  it('moves to the closest whole picture', () => {
    const settled = settle(beats, 0.51, lastFrame)
    expect(momentAt(beats, settled, lastFrame)!.frame).toBeCloseTo(20)
    expect(Math.abs(settled - 0.51)).toBeLessThan(0.02)
  })

  it('leaves a dissolve, and a shot that is still loading, where they are', () => {
    expect(settle(beats, 2.4, lastFrame)).toBe(2.4)
    expect(settle(beats, 0.4, () => undefined)).toBe(0.4)
  })
})
