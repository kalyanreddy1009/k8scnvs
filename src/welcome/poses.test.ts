// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { partWay, poseAt, transformOf } from './poses'
import type { Origin } from './poses'

const SCREEN = { width: 1000, height: 800 }
const MIDDLE = { x: 0, y: 0 }
const ORIGINS: Origin[] = ['left', 'right', 'above', 'below', 'far', 'near', 'here']

describe('partWay', () => {
  it('starts the parts one after another, and has them all in place at the end', () => {
    expect(partWay(0.1, 0)).toBeGreaterThan(partWay(0.1, 1))
    expect(partWay(0.1, 2)).toBe(0)
    for (const order of [0, 1, 5, 40]) expect(partWay(1, order)).toBe(1)
  })
})

describe('poseAt', () => {
  it.each(ORIGINS)('is in its place, fully visible, once a part from %s has arrived', (origin) => {
    expect(poseAt(origin, 1, 1, 0)).toEqual({ x: 0, y: 0, z: 0, turnX: 0, turnY: 0, opacity: 1 })
  })

  it.each([
    ['left', 'x', -1], ['right', 'x', 1], ['above', 'y', -1], ['below', 'y', 1], ['far', 'z', -1], ['near', 'z', 1],
  ] as const)('brings a part in from %s', (origin, axis, side) => {
    expect(Math.sign(poseAt(origin, 1, 0.2, 0)[axis])).toBe(side)
  })

  it('is invisible at first, and visible before it has stopped moving', () => {
    expect(poseAt('left', 1, 0, 0).opacity).toBe(0)
    expect(poseAt('left', 1, 0.6, 0).opacity).toBe(1)
    expect(poseAt('left', 1, 0.6, 0).x).toBeLessThan(0)
  })

  it('moves words less far than tiles', () => {
    expect(Math.abs(poseAt('left', 0.42, 0.2, 0).x)).toBeLessThan(Math.abs(poseAt('left', 1, 0.2, 0).x))
  })

  it.each(ORIGINS)('leaves past the reader, wherever it came from (%s)', (origin) => {
    const leaving = poseAt(origin, 1, 1, 0.4)
    expect(leaving.x).toBeCloseTo(0)
    expect(leaving.y).toBeCloseTo(0)
    expect(leaving.z).toBeGreaterThan(0)
    expect(leaving.opacity).toBeLessThan(1)
    expect(poseAt(origin, 1, 1, 1).opacity).toBe(0)
  })
})

describe('transformOf', () => {
  it('has no transform at all in its place, so the text is as sharp as any other', () => {
    expect(transformOf(poseAt('left', 1, 1, 0), MIDDLE, SCREEN)).toBe('none')
  })

  it('moves by shares of the screen', () => {
    const pose = { x: 0.5, y: -0.25, z: 0, turnX: 0, turnY: 0, opacity: 1 }
    expect(transformOf(pose, MIDDLE, SCREEN)).toContain('translate(500.0px, -200.0px)')
  })

  it('moves a part beside the middle outwards as it comes nearer, and inwards as it goes away', () => {
    const at = (z: number) => transformOf({ x: 0, y: 0, z, turnX: 0, turnY: 0, opacity: 1 }, { x: 100, y: 0 }, SCREEN)
    const shift = (transform: string) => Number(/translate\((-?[\d.]+)px/.exec(transform)![1])
    expect(shift(at(400))).toBeGreaterThan(0)
    expect(shift(at(-400))).toBeLessThan(0)
  })
})
