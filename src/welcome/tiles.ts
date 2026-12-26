// SPDX-License-Identifier: AGPL-3.0-only
import type { Origin } from './poses'

/** One panel of the app in its screenshot: left, top, width and height in percent, and where it comes from. */
export interface Tile {
  box: readonly [left: number, top: number, width: number, height: number]
  from: Origin
}

/**
 * The panels of each screenshot in public/welcome, by the value of data-tiles. Together they cover the whole
 * picture. Look at these numbers again when a screenshot is taken again.
 */
export const TILES: Readonly<Record<string, readonly Tile[]>> = {
  studio: [
    { box: [24.3, 6.9, 49.2, 54.6], from: 'far' },
    { box: [5.6, 6.9, 18.7, 88.1], from: 'left' },
    { box: [73.5, 6.9, 26.5, 88.1], from: 'right' },
    { box: [24.3, 61.5, 49.2, 33.5], from: 'below' },
    { box: [0, 6.9, 5.6, 93.1], from: 'left' },
    { box: [0, 0, 100, 6.9], from: 'above' },
    { box: [5.6, 95, 94.4, 5], from: 'below' },
  ],
  simulation: [
    { box: [43.3, 28.8, 56.7, 71.2], from: 'right' },
    { box: [5.6, 28.8, 37.7, 71.2], from: 'below' },
    { box: [0, 6.9, 5.6, 93.1], from: 'left' },
    { box: [5.6, 6.9, 94.4, 21.9], from: 'far' },
    { box: [0, 0, 100, 6.9], from: 'above' },
  ],
  learning: [
    { box: [55.1, 14.5, 44.9, 85.5], from: 'far' },
    { box: [22, 14.5, 33.1, 85.5], from: 'below' },
    { box: [0, 14.5, 22, 85.5], from: 'left' },
    { box: [0, 0, 100, 14.5], from: 'above' },
  ],
  helm: [
    { box: [0, 23.7, 33.8, 66.8], from: 'left' },
    { box: [33.8, 23.7, 66.2, 66.8], from: 'right' },
    { box: [0, 0, 100, 23.7], from: 'above' },
    { box: [0, 90.5, 100, 9.5], from: 'below' },
  ],
  cluster: [
    { box: [5.6, 24.2, 94.4, 58.6], from: 'far' },
    { box: [0, 24.2, 5.6, 58.6], from: 'left' },
    { box: [0, 0, 100, 24.2], from: 'above' },
    { box: [0, 82.8, 100, 17.2], from: 'below' },
  ],
}

/** Cuts a screenshot into its panels. They only show while they fly in, and the picture itself takes over from them. */
export function cutIntoTiles(picture: HTMLImageElement, tiles: readonly Tile[]): HTMLElement[] {
  return tiles.map(({ box: [left, top, width, height] }) => {
    const tile = document.createElement('div')
    tile.className = 'tile'
    tile.setAttribute('aria-hidden', 'true')
    Object.assign(tile.style, { left: `${left}%`, top: `${top}%`, width: `${width}%`, height: `${height}%` })
    const copy = picture.cloneNode() as HTMLImageElement
    copy.alt = ''
    copy.draggable = false
    Object.assign(copy.style, {
      left: `${-100 * left / width}%`,
      top: `${-100 * top / height}%`,
      width: `${1e4 / width}%`,
      height: `${1e4 / height}%`,
    })
    tile.append(copy)
    return tile
  })
}
