// SPDX-License-Identifier: AGPL-3.0-only

/** Decoded pictures kept on each side of the current one. All of them at once would need gigabytes. */
const KEEP_EACH_SIDE = 4
/** A decoded picture is hundreds of times larger than its file, so they are made a few at a time, closest first. */
const DECODES_AT_ONCE = 4

/** Keeps the compressed pictures, and decodes only the ones close to where the person is. */
export class FrameStore {
  readonly #pictures = new Map<number, Blob>()
  readonly #decoded = new Map<number, ImageBitmap>()
  readonly #decoding = new Set<number>()
  readonly #onReady: () => void
  #current = 0
  /** True while another shot is on screen. */
  #resting = false
  #closed = false

  constructor(onReady: () => void) {
    this.#onReady = onReady
  }

  add(index: number, picture: Blob): void {
    if (this.#closed) return
    this.#pictures.set(index, picture)
    this.#decodeNext()
  }

  /** Says where the film is now. Pictures around it get decoded, and the far ones are released. */
  moveTo(index: number): void {
    this.#current = index
    this.#resting = false
    this.#decodeNext()
    const shown = this.#closestDecoded(index)
    for (const [key, picture] of this.#decoded) {
      if (this.#isNear(key) || key === shown) continue
      picture.close()
      this.#decoded.delete(key)
    }
  }

  /** True when nothing has been added, or nothing that was added could be read. */
  get isEmpty(): boolean {
    return this.#pictures.size === 0
  }

  get(index: number): ImageBitmap | undefined {
    return this.#decoded.get(index)
  }

  nearest(index: number): ImageBitmap | undefined {
    const key = this.#closestDecoded(index)
    return key === undefined ? undefined : this.#decoded.get(key)
  }

  /** Frees the decoded pictures while another shot is on screen. The compressed ones stay, ready for the way back. */
  rest(): void {
    this.#resting = true
    this.#release()
  }

  /** This shot is about to be on screen again. */
  resume(): void {
    this.#resting = false
    this.#decodeNext()
  }

  close(): void {
    this.#closed = true
    this.#release()
    this.#pictures.clear()
  }

  #release(): void {
    for (const picture of this.#decoded.values()) picture.close()
    this.#decoded.clear()
  }

  #isNear(index: number): boolean {
    return Math.abs(index - this.#current) <= KEEP_EACH_SIDE
  }

  /** Until the gaps are filled, a picture further away can still be better than the best of the others. */
  #isWanted(index: number, others: Iterable<number>): boolean {
    if (this.#closed || this.#resting) return false
    const best = closest(others, this.#current)
    return this.#isNear(index) || best === undefined || Math.abs(index - this.#current) < Math.abs(best - this.#current)
  }

  #decodeNext(): void {
    while (this.#decoding.size < DECODES_AT_ONCE) {
      const waiting = [...this.#pictures.keys()].filter((index) => !this.#decoded.has(index) && !this.#decoding.has(index))
      const index = closest(waiting, this.#current)
      if (index === undefined || !this.#isWanted(index, [...this.#decoded.keys(), ...this.#decoding])) return
      this.#decode(index, this.#pictures.get(index)!)
    }
  }

  #closestDecoded(index: number): number | undefined {
    return closest(this.#decoded.keys(), index)
  }

  #decode(index: number, picture: Blob): void {
    this.#decoding.add(index)
    createImageBitmap(picture).then((bitmap) => {
      // The person may have scrolled on, or left, while this was being decoded.
      if (!this.#isWanted(index, this.#decoded.keys())) {
        bitmap.close()
        return
      }
      this.#decoded.set(index, bitmap)
      this.#onReady()
    }).catch(() => {
      // One picture that cannot be read is skipped. Its neighbours cover for it.
      this.#pictures.delete(index)
      if (!this.#closed) this.#onReady()
    }).finally(() => {
      this.#decoding.delete(index)
      this.#decodeNext()
    })
  }
}

function closest(keys: Iterable<number>, target: number): number | undefined {
  let best: number | undefined
  for (const key of keys) {
    if (best === undefined || Math.abs(key - target) < Math.abs(best - target)) best = key
  }
  return best
}
