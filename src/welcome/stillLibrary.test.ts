// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StillLibrary, stillName } from './stillLibrary'
import type { Beat } from './timeline'

const FOLDER = '/welcome/stills/'
const journeyStill: Beat = { rest: 1200, shot: 'journey', time: 0.36, still: true }
const helmStill: Beat = { rest: 3000, shot: 'helm', time: 1, still: true }
const movingBeat: Beat = { rest: 0, shot: 'journey', time: 0 }

interface FakePicture { source: string; close: ReturnType<typeof vi.fn> }

const flush = () => new Promise((resolve) => setTimeout(resolve))
const response = (body: Blob) => ({ ok: true, status: 200, blob: async () => body })

let fetchMock: ReturnType<typeof vi.fn>
let made: FakePicture[]
let libraries: StillLibrary[]

/** Each picture is named by the address it was downloaded from, so a test can tell which one it holds. */
function makeLibrary(layout: 'wide' | 'tall' = 'wide', onReady = vi.fn(), widest = Infinity): StillLibrary {
  const library = new StillLibrary(FOLDER, layout, widest, onReady)
  libraries.push(library)
  return library
}

const pictureOf = (value: ImageBitmap | undefined) => value as unknown as FakePicture | undefined

beforeEach(() => {
  made = []
  libraries = []
  fetchMock = vi.fn(async (url: string) => response(new Blob([url])))
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('createImageBitmap', vi.fn(async (blob: Blob) => {
    const fake: FakePicture = { source: await blob.text(), close: vi.fn() }
    made.push(fake)
    return fake
  }))
})

afterEach(() => {
  for (const library of libraries) library.close()
  vi.unstubAllGlobals()
})

describe('stillName', () => {
  it.each([
    [{ shot: 'journey', time: 0.36 }, 'journey-036'],
    [{ shot: 'journey', time: 1 }, 'journey-100'],
    [{ shot: 'journey', time: 0 }, 'journey-000'],
  ])('names %j as %s, as pack.py does', (beat, name) => {
    expect(stillName(beat)).toBe(name)
  })
})

describe('StillLibrary.get', () => {
  it('returns nothing and asks for nothing when the picture is not exactly there', () => {
    const library = makeLibrary()
    expect(library.get(journeyStill, false, 1920)).toBeUndefined()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('returns nothing and asks for nothing for a moment without a still', () => {
    const library = makeLibrary()
    expect(library.get(movingBeat, true, 1920)).toBeUndefined()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    [1280, 1920],
    [1600, 1920],
    [1601, 2560],
    [1920, 2560],
    [2560, 3840],
    [3840, 7680],
    [7680, 7680],
  ])('asks for the smallest width with a fifth more pixels than a canvas of %i, which is %i', (canvasWidth, width) => {
    makeLibrary().get(journeyStill, true, canvasWidth)
    expect(fetchMock).toHaveBeenCalledWith(`${FOLDER}journey-036-wide-${width}.avif`, expect.anything())
  })

  it('asks for the largest width there is, however wide the canvas', () => {
    makeLibrary().get(helmStill, true, 3840)
    expect(fetchMock).toHaveBeenCalledWith(`${FOLDER}helm-100-wide-7680.avif`, expect.anything())
  })

  it('returns the picture once it has loaded, and says so once', async () => {
    const onReady = vi.fn()
    const library = makeLibrary('wide', onReady)
    expect(library.get(journeyStill, true, 1920)).toBeUndefined()
    await flush()
    expect(pictureOf(library.get(journeyStill, true, 1920))?.source).toBe(`${FOLDER}journey-036-wide-2560.avif`)
    expect(onReady).toHaveBeenCalledTimes(1)
  })

  it('does not download the same moment again while it is loading or after it has loaded', async () => {
    const library = makeLibrary()
    library.get(journeyStill, true, 1920)
    library.get(journeyStill, true, 1920)
    await flush()
    library.get(journeyStill, true, 1920)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('drops the old picture and loads the new one when asked for another moment', async () => {
    const library = makeLibrary()
    library.get(journeyStill, true, 1920)
    await flush()
    const old = pictureOf(library.get(journeyStill, true, 1920))!
    expect(library.get(helmStill, true, 1920)).toBeUndefined()
    expect(old.close).toHaveBeenCalledTimes(1)
    await flush()
    expect(pictureOf(library.get(helmStill, true, 1920))?.source).toBe(`${FOLDER}helm-100-wide-2560.avif`)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('leaves nothing and throws nothing when the picture is missing (404)', async () => {
    fetchMock.mockImplementationOnce(async () => ({ ok: false, status: 404, blob: async () => new Blob() }))
    const onReady = vi.fn()
    const library = makeLibrary('wide', onReady)
    expect(() => library.get(journeyStill, true, 1920)).not.toThrow()
    await flush()
    expect(library.get(journeyStill, true, 1920)).toBeUndefined()
    expect(made).toHaveLength(0)
    expect(onReady).not.toHaveBeenCalled()
  })

  it('leaves nothing and throws nothing when the download fails', async () => {
    fetchMock.mockImplementationOnce(async () => { throw new TypeError('offline') })
    const onReady = vi.fn()
    const library = makeLibrary('wide', onReady)
    expect(() => library.get(journeyStill, true, 1920)).not.toThrow()
    await flush()
    expect(library.get(journeyStill, true, 1920)).toBeUndefined()
    expect(onReady).not.toHaveBeenCalled()
  })

  it('closes a picture that arrives after close(), and never shows it', async () => {
    let respond!: (value: ReturnType<typeof response>) => void
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => { respond = resolve }))
    const onReady = vi.fn()
    const library = makeLibrary('wide', onReady)
    library.get(journeyStill, true, 1920)
    library.close()
    respond(response(new Blob(['late'])))
    await flush()
    expect(made).toHaveLength(1)
    expect(made[0]!.close).toHaveBeenCalledTimes(1)
    expect(onReady).not.toHaveBeenCalled()
    expect(library.get(journeyStill, true, 1920)).toBeUndefined()
  })

  it('closes the picture it holds when closed', async () => {
    const library = makeLibrary()
    library.get(journeyStill, true, 1920)
    await flush()
    const held = pictureOf(library.get(journeyStill, true, 1920))!
    library.close()
    expect(held.close).toHaveBeenCalledTimes(1)
    expect(library.get(journeyStill, true, 1920)).toBeUndefined()
  })

  it('never asks for a picture wider than the graphics card takes, so an 8K canvas gets the 1920 one', () => {
    makeLibrary('wide', vi.fn(), 2048).get(journeyStill, true, 7680)
    expect(fetchMock).toHaveBeenCalledWith(`${FOLDER}journey-036-wide-1920.avif`, expect.anything())
  })

  it('asks for nothing when the graphics card takes no picture the layout has', () => {
    const library = makeLibrary('wide', vi.fn(), 1000)
    expect(library.get(journeyStill, true, 1920)).toBeUndefined()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('has no stills at all for the tall layout', () => {
    const library = makeLibrary('tall')
    expect(library.get(journeyStill, true, 1920)).toBeUndefined()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
