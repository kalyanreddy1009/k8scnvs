// SPDX-License-Identifier: AGPL-3.0-only
import type { Beat } from './timeline'
import { stillWidths } from './stillWidths'

/** A picture with somewhat more pixels than the canvas looks sharper than one with exactly as many. */
const SPARE = 1.2

/** The name of the still for a beat, as pack.py writes it. */
export function stillName({ shot, time }: Pick<Beat, 'shot' | 'time'>): string {
  return `${shot}-${String(Math.round(time * 100)).padStart(3, '0')}`
}

/**
 * Large pictures for the places where the film comes to rest. Moving pictures can be small, but one that
 * stands still on a large screen is looked at closely. Only the latest one is kept.
 */
export class StillLibrary {
  readonly #folder: string
  readonly #layout: 'wide' | 'tall'
  readonly #widest: number
  readonly #onReady: () => void
  #url = ''
  #picture: ImageBitmap | undefined
  #download = new AbortController()

  /** widest is the largest picture the graphics card takes. */
  constructor(folder: string, layout: 'wide' | 'tall', widest: number, onReady: () => void) {
    this.#folder = folder
    this.#layout = layout
    this.#widest = widest
    this.#onReady = onReady
  }

  /** The still for a beat, once it is here. Asking for it is what loads it. */
  get(beat: Beat, exactlyThere: boolean, canvasWidth: number): ImageBitmap | undefined {
    if (!exactlyThere || !beat.still) return undefined
    // There are no tall stills for phones: the moving pictures already have about as many pixels as their screens.
    const widths = this.#layout === 'wide' ? stillWidths(beat.shot).filter((width) => width <= this.#widest) : []
    const width = widths.find((candidate) => candidate >= canvasWidth * SPARE) ?? widths.at(-1)
    if (!width) return undefined
    const url = `${this.#folder}${stillName(beat)}-${this.#layout}-${width}.avif`
    if (url !== this.#url) void this.#load(url)
    return this.#picture
  }

  close(): void {
    this.#download.abort()
    this.#picture?.close()
    this.#picture = undefined
  }

  async #load(url: string): Promise<void> {
    this.close()
    this.#url = url
    const { signal } = this.#download = new AbortController()
    try {
      const response = await fetch(url, { signal })
      if (!response.ok) return
      const picture = await createImageBitmap(await response.blob())
      if (signal.aborted) {
        picture.close()
        return
      }
      this.#picture = picture
      this.#onReady()
    } catch {
      // The film itself is already on screen. It only stays a little softer.
    }
  }
}
