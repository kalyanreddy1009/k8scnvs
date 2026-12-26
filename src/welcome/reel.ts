// SPDX-License-Identifier: AGPL-3.0-only
import { readFramePack } from './framePack'
import { FrameStore } from './frameStore'

/** One shot of the film. It downloads when it is asked for. */
export class Reel {
  readonly #url: string
  readonly #store: FrameStore
  readonly #onReady: () => void
  #download: AbortController | undefined
  #last: number | undefined
  #failure: Error | undefined
  #complete = false

  constructor(url: string, onReady: () => void) {
    this.#url = url
    this.#store = new FrameStore(onReady)
    this.#onReady = onReady
  }

  /** The last frame number, once the start of the file has arrived. */
  get last(): number | undefined {
    return this.#last
  }

  /** Why this shot cannot be shown, if it cannot. A download that broke off halfway still leaves pictures to show. */
  get failure(): Error | undefined {
    if (!this.#store.isEmpty) return undefined
    return this.#failure ?? (this.#complete ? new Error(`None of the pictures in ${this.#url} could be read.`) : undefined)
  }

  load(): void {
    this.#store.resume()
    if (this.#download || this.#complete || this.#failure) return
    const { signal } = this.#download = new AbortController()
    this.#read(signal).then(() => {
      if (!signal.aborted) this.#complete = true
    }, (error: unknown) => {
      if (!signal.aborted) this.#failure = error instanceof Error ? error : new Error(String(error))
    }).finally(() => {
      if (signal.aborted) return
      this.#download = undefined
      this.#onReady()
    })
  }

  /**
   * The pictures for a frame number, which can lie between two. While the right ones are on their way
   * it answers with the closest one there is.
   */
  at(frame: number): { first: ImageBitmap; second?: ImageBitmap | undefined; mix: number } | undefined {
    this.#store.moveTo(Math.round(frame))
    const index = Math.floor(frame)
    const mix = frame - index
    const first = this.#store.get(index)
    const second = mix > 0 ? this.#store.get(index + 1) : undefined
    if (first && (mix === 0 || second)) return { first, second, mix }
    const best = this.#store.nearest(frame)
    return best && { first: best, mix: 0 }
  }

  /** Another shot is on screen. An unfinished download stops, so it does not slow down the one being looked at. */
  rest(): void {
    this.#stopDownload()
    this.#store.rest()
  }

  close(): void {
    this.#stopDownload()
    this.#store.close()
  }

  #stopDownload(): void {
    this.#download?.abort()
    this.#download = undefined
  }

  async #read(signal: AbortSignal): Promise<void> {
    const response = await fetch(this.#url, { signal })
    if (!response.ok || !response.body) throw new Error(`${this.#url} answered ${response.status}.`)
    await readFramePack(response.body, (header) => {
      if (signal.aborted) return
      this.#last = header.count - 1
      this.#onReady()
    }, (index, picture) => {
      if (!signal.aborted) this.#store.add(index, picture)
    })
  }
}
