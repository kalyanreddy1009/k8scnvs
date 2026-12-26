// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Reel } from './reel'

const URL_OF_SHOT = '/welcome/films/journey-wide.bin'
const encoder = new TextEncoder()
const flush = () => new Promise((resolve) => setTimeout(resolve))

interface Feed { push: (bytes: Uint8Array) => void; end: () => void }
interface Decoded { frame: number; close: ReturnType<typeof vi.fn> }

let feed: Feed
let decodeFails: boolean
/** A real fetch errors the body when it is aborted. Some tests turn this off to send bytes past an abort. */
let honourAbort: boolean
let decoded: Decoded[]
let fetchMock: ReturnType<typeof vi.fn>

/** A pack header that lists the given frames. Each picture is index + 1 bytes long, so its size gives its frame. */
function headerBytes(count: number, indices: number[]): Uint8Array {
  const json = encoder.encode(JSON.stringify({
    type: 'image/avif',
    count,
    width: 16,
    height: 9,
    frames: indices.map((index) => [index, index + 1]),
  }))
  const bytes = new Uint8Array(8 + json.length)
  bytes.set(encoder.encode('K8SF'))
  new DataView(bytes.buffer).setUint32(4, json.length, true)
  bytes.set(json, 8)
  return bytes
}

const pictureBytes = (index: number) => new Uint8Array(index + 1).fill(index)

const frameOf = (bitmap: ImageBitmap | undefined) => (bitmap as unknown as Decoded | undefined)?.frame

/** A download that the test feeds by hand. Stopping it, as close() does, errors the stream like a real fetch. */
function serve(init: RequestInit): { ok: boolean; status: number; body: ReadableStream<Uint8Array> } {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      feed = {
        push: (bytes) => controller.enqueue(bytes),
        end: () => controller.close(),
      }
      if (honourAbort) init.signal?.addEventListener('abort', () => controller.error(new DOMException('Stopped.', 'AbortError')))
    },
  })
  return { ok: true, status: 200, body: stream }
}

beforeEach(() => {
  decodeFails = false
  honourAbort = true
  decoded = []
  fetchMock = vi.fn(async (_url: string, init: RequestInit) => serve(init))
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('createImageBitmap', vi.fn(async (blob: Blob) => {
    if (decodeFails) throw new Error('This picture is broken.')
    const bitmap: Decoded = { frame: blob.size - 1, close: vi.fn() }
    decoded.push(bitmap)
    return bitmap
  }))
})

afterEach(() => vi.unstubAllGlobals())

describe('Reel', () => {
  it('fetches the file once, even when asked to load twice', async () => {
    const reel = new Reel(URL_OF_SHOT, () => {})
    reel.load()
    reel.load()
    await flush()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith(URL_OF_SHOT, expect.anything())
  })

  it('has no last frame until the header arrives, then the count minus one', async () => {
    const reel = new Reel(URL_OF_SHOT, () => {})
    reel.load()
    await flush()
    expect(reel.last).toBeUndefined()
    feed.push(headerBytes(10, [0]))
    await flush()
    expect(reel.last).toBe(9)
  })

  it('shows the nearest picture while the exact one is still on its way', async () => {
    const reel = new Reel(URL_OF_SHOT, () => {})
    reel.load()
    feed.push(headerBytes(10, [0, 5]))
    feed.push(pictureBytes(0))
    await flush()
    const interim = reel.at(5)
    expect(frameOf(interim?.first)).toBe(0)
    expect(interim?.mix).toBe(0)
    feed.push(pictureBytes(5))
    await flush()
    expect(frameOf(reel.at(5)?.first)).toBe(5)
  })

  it('mixes the two pictures either side of a frame once both are decoded', async () => {
    const reel = new Reel(URL_OF_SHOT, () => {})
    reel.load()
    feed.push(headerBytes(10, [3, 4]))
    feed.push(pictureBytes(3))
    feed.push(pictureBytes(4))
    await flush()
    const mixed = reel.at(3.25)
    expect(frameOf(mixed?.first)).toBe(3)
    expect(frameOf(mixed?.second)).toBe(4)
    expect(mixed?.mix).toBeCloseTo(0.25, 6)
  })

  it('shows one picture with no mix while the next frame of a pair is still missing', async () => {
    const reel = new Reel(URL_OF_SHOT, () => {})
    reel.load()
    feed.push(headerBytes(10, [3]))
    feed.push(pictureBytes(3))
    await flush()
    const single = reel.at(3.25)
    expect(frameOf(single?.first)).toBe(3)
    expect(single?.second).toBeUndefined()
    expect(single?.mix).toBe(0)
  })

  it('sets a failure when the file is missing (404)', async () => {
    fetchMock.mockImplementationOnce(async () => ({ ok: false, status: 404, body: null }))
    const reel = new Reel(URL_OF_SHOT, () => {})
    reel.load()
    await flush()
    expect(reel.failure).toBeInstanceOf(Error)
    expect(reel.failure?.message).toContain('404')
  })

  it('gives a failure once every listed picture has arrived and none could be decoded', async () => {
    decodeFails = true
    const reel = new Reel(URL_OF_SHOT, () => {})
    reel.load()
    feed.push(headerBytes(10, [0, 1]))
    feed.push(pictureBytes(0))
    await flush()
    expect(reel.failure).toBeUndefined()
    feed.push(pictureBytes(1))
    await flush()
    expect(reel.failure).toBeInstanceOf(Error)
    expect(reel.failure?.message).toContain('could be read')
  })

  it('stops the download on close(), and calls nothing afterwards', async () => {
    const onReady = vi.fn()
    const reel = new Reel(URL_OF_SHOT, onReady)
    reel.load()
    feed.push(headerBytes(10, [0]))
    await flush()
    expect(onReady).toHaveBeenCalledTimes(1)
    reel.close()
    await flush()
    expect(fetchMock.mock.calls[0]![1].signal.aborted).toBe(true)
    expect(onReady).toHaveBeenCalledTimes(1)
  })

  it('stops a download on rest() without calling it a failure, keeps the last frame, and starts again on load()', async () => {
    const reel = new Reel(URL_OF_SHOT, () => {})
    reel.load()
    feed.push(headerBytes(10, [0, 1]))
    feed.push(pictureBytes(0))
    await flush()
    expect(reel.last).toBe(9)

    reel.rest()
    await flush()
    expect(reel.failure).toBeUndefined()
    expect(reel.last).toBe(9)

    reel.load()
    await flush()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    feed.push(headerBytes(10, [0, 1]))
    feed.push(pictureBytes(0))
    feed.push(pictureBytes(1))
    feed.end()
    await flush()
    expect(reel.failure).toBeUndefined()
    // Asking for a frame is what starts its decode after a rest, so the picture comes on the next turn.
    reel.at(1)
    await flush()
    expect(frameOf(reel.at(1)?.first)).toBe(1)
  })

  it('does not download again after a complete download is rested and loaded', async () => {
    const reel = new Reel(URL_OF_SHOT, () => {})
    reel.load()
    feed.push(headerBytes(10, [0]))
    feed.push(pictureBytes(0))
    feed.end()
    await flush()
    reel.rest()
    reel.load()
    await flush()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('decodes no picture that arrives after rest()', async () => {
    honourAbort = false
    const reel = new Reel(URL_OF_SHOT, () => {})
    reel.load()
    feed.push(headerBytes(10, [0, 1]))
    await flush()
    reel.rest()
    const decodesBefore = decoded.length
    feed.push(pictureBytes(0))
    feed.push(pictureBytes(1))
    await flush()
    expect(decoded.length).toBe(decodesBefore)
    expect(reel.at(0)).toBeUndefined()
    expect(reel.failure).toBeUndefined()
  })
})
