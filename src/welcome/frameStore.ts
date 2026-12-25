// SPDX-License-Identifier: AGPL-3.0-only

/** Decoded pictures kept on each side of the current one. All of them at once would need hundreds of megabytes. */
const KEEP_EACH_SIDE = 6

/** Keeps the compressed pictures, and decodes only the ones close to where the person is. */
export class FrameStore {
  readonly #pictures = new Map<number, Blob>()
  readonly #decoded = new Map<number, ImageBitmap>()
  readonly #decoding = new Set<number>()
  readonly #onReady: () => void
  #current = 0
  #closed = false

  constructor(onReady: () => void) {
    this.#onReady = onReady
  }

  add(index: number, picture: Blob): void {
    this.#pictures.set(index, picture)
    if (this.#isWanted(index)) this.#decode(index)
  }

  /** Says where the story is now. Pictures around it get decoded, and the far ones are released. */
  moveTo(index: number): void {
    this.#current = index
    for (let step = 0; step <= KEEP_EACH_SIDE; step += 1) {
      this.#decode(index + step)
      this.#decode(index - step)
    }
    if (!this.#hasNearPicture()) this.#decode(this.#closestPicture())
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

  close(): void {
    this.#closed = true
    for (const picture of this.#decoded.values()) picture.close()
    this.#decoded.clear()
    this.#pictures.clear()
  }

  #isNear(index: number): boolean {
    return Math.abs(index - this.#current) <= KEEP_EACH_SIDE
  }

  /** Until the gaps are filled, a picture further away can still be the best one to show. */
  #isWanted(index: number): boolean {
    const shown = this.#closestDecoded(this.#current)
    return this.#isNear(index) || shown === undefined || Math.abs(index - this.#current) < Math.abs(shown - this.#current)
  }

  #hasNearPicture(): boolean {
    return [...this.#pictures.keys()].some((index) => this.#isNear(index))
  }

  #closestPicture(): number {
    return closest(this.#pictures.keys(), this.#current) ?? -1
  }

  #closestDecoded(index: number): number | undefined {
    return closest(this.#decoded.keys(), index)
  }

  #decode(index: number): void {
    const picture = this.#pictures.get(index)
    if (!picture || this.#decoded.has(index) || this.#decoding.has(index)) return
    this.#decoding.add(index)
    createImageBitmap(picture).then((bitmap) => {
      // The person may have scrolled on, or left, while this was being decoded.
      if (this.#closed || !this.#isWanted(index)) {
        bitmap.close()
        return
      }
      this.#decoded.set(index, bitmap)
      this.#onReady()
    }).catch(() => {
      // One picture that cannot be read is skipped. Its neighbours cover for it.
      this.#pictures.delete(index)
      if (!this.#closed) this.#onReady()
    }).finally(() => this.#decoding.delete(index))
  }
}

function closest(keys: Iterable<number>, target: number): number | undefined {
  let best: number | undefined
  for (const key of keys) {
    if (best === undefined || Math.abs(key - target) < Math.abs(best - target)) best = key
  }
  return best
}
