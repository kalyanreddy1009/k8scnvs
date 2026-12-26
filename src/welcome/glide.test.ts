// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { Glide } from './glide'

/** Every place it passes on its way, one step at a time. */
function follow(glide: Glide, seconds: number, step = 1 / 60): number[] {
  return Array.from({ length: Math.round(seconds / step) }, () => {
    glide.step(step)
    return glide.value
  })
}

describe('Glide', () => {
  it('arrives exactly, without ever going past its target', () => {
    const glide = new Glide()
    glide.aim(400)
    const places = follow(glide, 2)
    expect(Math.max(...places)).toBe(400)
    expect(glide.resting).toBe(true)
  })

  it('sets off and arrives gently, with its largest step in between', () => {
    const glide = new Glide()
    glide.aim(400)
    const places = [0, ...follow(glide, 1)]
    const steps = places.slice(1).map((place, index) => place - places[index]!)
    const largest = steps.indexOf(Math.max(...steps))
    expect(largest).toBeGreaterThan(2)
    expect(steps[0]).toBeLessThan(steps[largest]! / 2)
    expect(steps[40]).toBeLessThan(steps[largest]! / 10)
  })

  it('goes the same way on a slow and on a fast screen', () => {
    const [slow, fast] = [new Glide(), new Glide()]
    slow.aim(400)
    fast.aim(400)
    follow(slow, 0.3, 1 / 30)
    follow(fast, 0.3, 1 / 150)
    expect(slow.value).toBeCloseTo(fast.value, 6)
  })

  it('keeps its speed when it is sent further, so a turning wheel gives one movement', () => {
    const glide = new Glide()
    glide.aim(100)
    const before = follow(glide, 0.1).at(-1)! - follow(new Glide(), 0.1).at(-1)!
    const place = glide.value
    glide.aim(200)
    glide.step(1 / 60)
    expect(before).toBeGreaterThan(0)
    expect(glide.value - place).toBeGreaterThan(100 / 60)
  })

  it('turns around on the way without a jump', () => {
    const glide = new Glide()
    glide.aim(400)
    follow(glide, 0.15)
    const turned = glide.value
    glide.aim(0)
    const places = follow(glide, 2)
    expect(Math.abs(places[0]! - turned)).toBeLessThan(40)
    expect(places.at(-1)).toBe(0)
  })

  it('jumps at once when asked to, and stays there', () => {
    const glide = new Glide()
    glide.aim(400)
    follow(glide, 0.1)
    glide.jump(1000)
    glide.aim(1000)
    expect(glide.resting).toBe(true)
    glide.step(1 / 60)
    expect(glide.value).toBe(1000)
  })

  it('catches up sooner with a shorter response', () => {
    const [wheel, finger] = [new Glide(), new Glide(0.3)]
    wheel.aim(100)
    finger.aim(100)
    follow(wheel, 0.1)
    follow(finger, 0.1)
    expect(finger.value).toBeGreaterThan(wheel.value)
  })
})
