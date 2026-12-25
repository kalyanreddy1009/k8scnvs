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
    expect(store.get(36)).toBeDefined()
    expect(store.get(37)).toBeUndefined()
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
