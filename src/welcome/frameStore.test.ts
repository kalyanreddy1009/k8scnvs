// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FrameStore } from './frameStore'

interface FakePicture { id: number; close: ReturnType<typeof vi.fn> }

const made: FakePicture[] = []
const settle = () => new Promise((resolve) => setTimeout(resolve))
/** The size of the blob says which picture it is. */
const picture = (id: number) => new Blob([new Uint8Array(id + 1)])

beforeEach(() => {
  made.length = 0
  vi.stubGlobal('createImageBitmap', vi.fn(async (blob: Blob) => {
    const fake = { id: blob.size - 1, close: vi.fn() }
    made.push(fake)
    return fake
  }))
})
afterEach(() => vi.unstubAllGlobals())

describe('FrameStore', () => {
  it('decodes only the pictures around the current one', async () => {
    const store = new FrameStore(() => {})
    for (let index = 0; index < 60; index += 1) store.add(index, picture(index))
    await settle()
    store.moveTo(30)
    await settle()
    expect(store.get(30)).toBeDefined()
    expect(store.get(34)).toBeDefined()
    expect(store.get(35)).toBeUndefined()
    expect(store.get(0)).toBeUndefined()
    expect(made.find(({ id }) => id === 0)!.close).toHaveBeenCalled()
  })

  it('shows the closest picture until the right one has arrived', async () => {
    const onReady = vi.fn()
    const store = new FrameStore(onReady)
    store.moveTo(50)
    store.add(0, picture(0))
    await settle()
    expect(store.nearest(50)).toMatchObject({ id: 0 })
    store.add(64, picture(64))
    store.moveTo(50)
    await settle()
    expect(store.nearest(50)).toMatchObject({ id: 64 })
    store.add(50, picture(50))
    await settle()
    expect(store.nearest(50)).toMatchObject({ id: 50 })
    expect(onReady).toHaveBeenCalledTimes(3)
  })

  it('carries on without a picture that cannot be read', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn(async (blob: Blob) => {
      if (blob.size === 6) throw new Error('broken')
      return { id: blob.size - 1, close: vi.fn() }
    }))
    const store = new FrameStore(() => {})
    store.moveTo(5)
    store.add(5, picture(5))
    store.add(4, picture(4))
    await settle()
    expect(store.get(5)).toBeUndefined()
    expect(store.nearest(5)).toMatchObject({ id: 4 })
  })

  it('is empty again when no picture can be read, and says so', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn(async () => { throw new Error('broken') }))
    const store: FrameStore = new FrameStore(() => store.moveTo(0))
    expect(store.isEmpty).toBe(true)
    for (const index of [0, 40, 80]) store.add(index, picture(index))
    expect(store.isEmpty).toBe(false)
    await vi.waitFor(() => expect(store.isEmpty).toBe(true))
  })

  it('frees its pictures while another shot is on screen, and shows them again afterwards', async () => {
    const store = new FrameStore(() => {})
    for (let index = 0; index < 3; index += 1) store.add(index, picture(index))
    store.moveTo(1)
    await settle()
    store.rest()
    expect(store.get(1)).toBeUndefined()
    for (const { close } of made) expect(close).toHaveBeenCalledTimes(1)

    const before = made.length
    store.add(3, picture(3))
    await settle()
    expect(made).toHaveLength(before)

    store.moveTo(1)
    await settle()
    expect(store.get(1)).toMatchObject({ id: 1 })
  })

  it('releases every picture when closed, including one still being decoded', async () => {
    const store = new FrameStore(() => {})
    store.add(0, picture(0))
    await settle()
    store.add(1, picture(1))
    store.close()
    await settle()
    expect(made).toHaveLength(2)
    for (const { close } of made) expect(close).toHaveBeenCalled()
  })
})

interface Pending { index: number; resolve: (bitmap: FakePicture) => void }

/** Decodes wait until the test lets them finish, so the number in progress can be counted. */
function deferDecodes() {
  const pending: Pending[] = []
  const decode = vi.fn((blob: Blob) => new Promise<FakePicture>((resolve) => {
    pending.push({ index: blob.size - 1, resolve: (bitmap) => resolve(bitmap) })
  }))
  vi.stubGlobal('createImageBitmap', decode)
  return { pending, decode }
}

/** Lets every decode that is waiting finish, and the ones they start, until none is left. */
async function finishAll(pending: Pending[]) {
  while (pending.length > 0) {
    const batch = pending.splice(0)
    for (const { index, resolve } of batch) resolve({ id: index, close: vi.fn() })
    await settle()
  }
}

describe('FrameStore decoding limits', () => {
  it('starts at most four decodes when sixty pictures arrive before any has finished, then the ones closest to the current one', async () => {
    const { pending, decode } = deferDecodes()
    const store = new FrameStore(() => {})
    store.moveTo(30)
    for (let index = 0; index < 60; index += 1) store.add(index, picture(index))
    expect(decode.mock.calls.length).toBeLessThanOrEqual(4)
    expect(pending).toHaveLength(decode.mock.calls.length)

    const first = pending.splice(0)
    for (const { index, resolve } of first) resolve({ id: index, close: vi.fn() })
    await settle()
    const next = pending.map(({ index }) => index)
    expect(next).toHaveLength(4)
    expect(next).toContain(30)
    expect(next.every((index) => Math.abs(index - 30) <= 3)).toBe(true)
  })

  it('decodes the pictures near the current one once the earlier decodes have finished', async () => {
    const { pending } = deferDecodes()
    const store = new FrameStore(() => {})
    store.moveTo(30)
    for (let index = 0; index < 60; index += 1) store.add(index, picture(index))
    await finishAll(pending)
    for (let index = 26; index <= 34; index += 1) expect(store.get(index)).toBeDefined()
    expect(store.get(10)).toBeUndefined()
  })

  it('decodes nothing and keeps nothing after close(), including pictures added later', async () => {
    const { pending, decode } = deferDecodes()
    const store = new FrameStore(() => {})
    store.add(0, picture(0))
    expect(pending).toHaveLength(1)
    store.close()
    const [inFlight] = pending
    const bitmap: FakePicture = { id: 0, close: vi.fn() }
    inFlight!.resolve(bitmap)
    await settle()
    expect(bitmap.close).toHaveBeenCalledTimes(1)
    expect(store.get(0)).toBeUndefined()

    const calls = decode.mock.calls.length
    store.add(5, picture(5))
    await settle()
    expect(decode.mock.calls.length).toBe(calls)
  })

  it('decodes nothing while resting, and decodes again once the film moves', async () => {
    const decode = vi.fn(async (blob: Blob) => ({ id: blob.size - 1, close: vi.fn() }))
    vi.stubGlobal('createImageBitmap', decode)
    const store = new FrameStore(() => {})
    store.rest()
    for (let index = 0; index < 4; index += 1) store.add(index, picture(index))
    await settle()
    expect(decode).not.toHaveBeenCalled()

    store.moveTo(1)
    await settle()
    expect(store.get(1)).toBeDefined()
  })
})
