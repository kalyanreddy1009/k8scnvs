// SPDX-License-Identifier: AGPL-3.0-only
import { clamp } from './timeline'

/** Where a part of a scene comes from. Far is out of the depth of the picture, near is from behind the reader. */
export type Origin = 'left' | 'right' | 'above' | 'below' | 'far' | 'near' | 'here'

export interface Pose {
  /** Shares of the width and the height of the screen. */
  x: number
  y: number
  /** Towards the reader, in the same unit as DEPTH. */
  z: number
  turnX: number
  turnY: number
  opacity: number
}

/** The distance between the reader and the page. Smaller makes the depth stronger. */
const DEPTH = 1400
const PLACED: Pose = { x: 0, y: 0, z: 0, turnX: 0, turnY: 0, opacity: 1 }
const ORIGINS: Readonly<Record<Origin, Omit<Pose, 'opacity'>>> = {
  left: { x: -0.4, y: 0, z: -260, turnX: 0, turnY: 26 },
  right: { x: 0.4, y: 0, z: -260, turnX: 0, turnY: -26 },
  above: { x: 0, y: -0.6, z: -220, turnX: -24, turnY: 0 },
  below: { x: 0, y: 0.6, z: -220, turnX: 24, turnY: 0 },
  far: { x: 0, y: 0, z: -2400, turnX: 0, turnY: 0 },
  near: { x: 0, y: 0, z: 480, turnX: 0, turnY: 0 },
  here: { x: 0, y: 0, z: 0, turnX: 0, turnY: 0 },
}
/** Words travel less than tiles, so they can be read early. */
export const WORDS_TRAVEL = 0.42
/** Everything leaves the same way: past the reader, who moves on into the picture. */
const PASSING = 860
/** Parts start one after another. All of them have arrived at the end. */
const STAGGER = 0.09
const LAST_START = 0.4
const VISIBLE_AFTER = 0.5
const GONE_AFTER = 0.55

const arrive = (way: number) => 1 - (1 - way) ** 3
const depart = (way: number) => way * way

/** How far one part has come when the whole scene has come this far. */
export function partWay(entered: number, order: number): number {
  const start = Math.min(LAST_START, order * STAGGER)
  return clamp((entered - start) / (1 - LAST_START))
}

/** The pose of a part. entered and left go from 0 to 1 while its scene comes and goes. */
export function poseAt(origin: Origin, travel: number, entered: number, left: number): Pose {
  if (entered >= 1 && left <= 0) return PLACED
  const rest = (1 - arrive(entered)) * travel
  const from = ORIGINS[origin]
  return {
    x: from.x * rest,
    y: from.y * rest,
    z: from.z * rest + PASSING * depart(left),
    turnX: from.turnX * rest,
    turnY: from.turnY * rest,
    opacity: (origin === 'here' ? 1 : clamp(entered / VISIBLE_AFTER)) * (1 - clamp(left / GONE_AFTER)),
  }
}

export interface Place {
  /** From the middle of the screen to the middle of the part, in pixels. */
  x: number
  y: number
}

export interface Screen {
  width: number
  height: number
}

/**
 * The CSS for a pose. All parts share one vanishing point in the middle of the screen, wherever they sit in the
 * page, so what comes nearer also moves outwards.
 */
export function transformOf(pose: Pose, place: Place, screen: Screen): string {
  if (pose === PLACED) return 'none'
  const nearer = DEPTH / (DEPTH - pose.z) - 1
  const x = (pose.x * screen.width + place.x * nearer).toFixed(1)
  const y = (pose.y * screen.height + place.y * nearer).toFixed(1)
  return `translate(${x}px, ${y}px) perspective(${DEPTH}px) translateZ(${pose.z.toFixed(1)}px) rotateX(${pose.turnX.toFixed(2)}deg) rotateY(${pose.turnY.toFixed(2)}deg)`
}
