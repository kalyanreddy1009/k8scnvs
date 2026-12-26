// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vitest'
import { cover, createProjector } from './projector'
import type { Framing, View } from './projector'

const CENTRED: Framing = { x: 0.5, y: 0.5, horizon: 0.5 }
const WIDE_PICTURE = { width: 1600, height: 900 }
const SQUARE_PICTURE = { width: 900, height: 900 }
const FULL_HD = { width: 1920, height: 1080 }
const SQUARE_SCREEN = { width: 900, height: 900 }
const WIDE_SCREEN = { width: 1600, height: 900 }

function expectCrop(actual: { x: number; y: number; width: number; height: number }, expected: number[]): void {
  const [x, y, width, height] = expected
  expect(actual.x).toBeCloseTo(x!, 6)
  expect(actual.y).toBeCloseTo(y!, 6)
  expect(actual.width).toBeCloseTo(width!, 6)
  expect(actual.height).toBeCloseTo(height!, 6)
}

/** A canvas whose only context is the one given. Anything else answers null, as a machine without it would. */
function canvasWith(contexts: Record<string, unknown>): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = FULL_HD.width
  canvas.height = FULL_HD.height
  canvas.getContext = vi.fn((kind: string) => contexts[kind] ?? null) as unknown as HTMLCanvasElement['getContext']
  return canvas
}

interface Drawn { picture: unknown; alpha: number; args: number[] }

/** A 2d context that records what was drawn and the opacity it was drawn at. */
function recordingPaint() {
  const drawn: Drawn[] = []
  const paint = { globalAlpha: 1, drawImage: vi.fn() }
  paint.drawImage.mockImplementation((picture: unknown, ...args: number[]) => {
    drawn.push({ picture, alpha: paint.globalAlpha, args })
  })
  return { paint, drawn }
}

const picture = (width: number, height: number) => ({ width, height }) as unknown as ImageBitmap

function viewWith(over: Partial<View> = {}): View {
  return { first: picture(1600, 900), mix: 0, dissolving: false, sharpness: 0, blur: 0, arrival: 1, seconds: 0, ...over }
}

describe('cover', () => {
  it('gives the whole picture when the screen has the same shape', () => {
    expectCrop(cover(FULL_HD, { width: 960, height: 540 }, CENTRED), [0, 0, 1, 1])
    expectCrop(cover(FULL_HD, { width: 960, height: 540 }, { x: 0, y: 1, horizon: 0 }), [0, 0, 1, 1])
  })

  it('crops only the width of a picture on a narrower screen, placed by framing.x', () => {
    expectCrop(cover(WIDE_PICTURE, SQUARE_SCREEN, { x: 0, y: 0.5, horizon: 0.5 }), [0, 0, 0.5625, 1])
    expectCrop(cover(WIDE_PICTURE, SQUARE_SCREEN, { x: 1, y: 0.5, horizon: 0.5 }), [0.4375, 0, 0.5625, 1])
    expectCrop(cover(WIDE_PICTURE, SQUARE_SCREEN, { x: 0.5, y: 0.5, horizon: 0.5 }), [0.21875, 0, 0.5625, 1])
  })

  it('crops only the height of a picture on a wider screen, placed by framing.y', () => {
    expectCrop(cover(SQUARE_PICTURE, WIDE_SCREEN, { x: 0.5, y: 0, horizon: 0.5 }), [0, 0, 1, 0.5625])
    expectCrop(cover(SQUARE_PICTURE, WIDE_SCREEN, { x: 0.5, y: 1, horizon: 0.5 }), [0, 0.4375, 1, 0.5625])
  })

  it('keeps the crop inside the picture for any screen shape and framing', () => {
    const screens = [{ width: 390, height: 844 }, SQUARE_SCREEN, WIDE_SCREEN, { width: 7680, height: 4320 }]
    const pictures = [WIDE_PICTURE, SQUARE_PICTURE, { width: 800, height: 1600 }]
    const framings = [0, 0.3, 1].flatMap((x) => [0, 0.7, 1].map((y) => ({ x, y, horizon: 0.5 })))
    for (const screen of screens) {
      for (const shape of pictures) {
        for (const framing of framings) {
          const crop = cover(shape, screen, framing)
          expect(crop.x).toBeGreaterThanOrEqual(0)
          expect(crop.y).toBeGreaterThanOrEqual(0)
          expect(crop.width).toBeGreaterThan(0)
          expect(crop.height).toBeGreaterThan(0)
          expect(crop.x + crop.width).toBeLessThanOrEqual(1 + 1e-9)
          expect(crop.y + crop.height).toBeLessThanOrEqual(1 + 1e-9)
        }
      }
    }
  })
})

describe('createProjector', () => {
  it('has no projector when the canvas cannot be drawn on at all', () => {
    expect(createProjector(canvasWith({}), CENTRED, () => {})).toBeUndefined()
  })

  it('falls back to a 2d canvas when there is no webgl2, and says it is not live', () => {
    const { paint } = recordingPaint()
    const projector = createProjector(canvasWith({ '2d': paint }), CENTRED, () => {})
    expect(projector).toBeDefined()
    expect(projector!.live).toBe(false)
  })

  describe('the 2d projector', () => {
    it('paints the first picture, then the second at the mix, then the sharp still at its sharpness', () => {
      const { paint, drawn } = recordingPaint()
      const projector = createProjector(canvasWith({ '2d': paint }), CENTRED, () => {})!
      const first = picture(1600, 900)
      const second = picture(1600, 900)
      const sharp = picture(3840, 2160)
      projector.draw(viewWith({ first, second, mix: 0.4, sharp, sharpness: 0.7 }))
      expect(drawn.map(({ picture: drawnPicture }) => drawnPicture)).toEqual([first, second, sharp])
      expect(drawn.map(({ alpha }) => alpha)).toEqual([1, 0.4, 0.7])
    })

    it('skips the second picture when there is none, or when it is not mixed in yet', () => {
      const { paint, drawn } = recordingPaint()
      const projector = createProjector(canvasWith({ '2d': paint }), CENTRED, () => {})!
      projector.draw(viewWith({ second: undefined, mix: 0.5 }))
      projector.draw(viewWith({ second: picture(1600, 900), mix: 0 }))
      expect(drawn).toHaveLength(2)
      expect(drawn.every(({ alpha }) => alpha === 1)).toBe(true)
    })

    it('skips the sharp still when there is none, or when its sharpness is 0', () => {
      const { paint, drawn } = recordingPaint()
      const projector = createProjector(canvasWith({ '2d': paint }), CENTRED, () => {})!
      projector.draw(viewWith({ sharp: undefined, sharpness: 1 }))
      projector.draw(viewWith({ sharp: picture(3840, 2160), sharpness: 0 }))
      expect(drawn).toHaveLength(2)
      expect(drawn.every(({ picture: drawnPicture }) => drawnPicture !== undefined)).toBe(true)
      expect(drawn.map(({ alpha }) => alpha)).toEqual([1, 1])
    })

    it('draws a picture across the whole canvas, cropped the way cover says', () => {
      const { paint, drawn } = recordingPaint()
      const projector = createProjector(canvasWith({ '2d': paint }), CENTRED, () => {})!
      projector.draw(viewWith({ first: picture(1600, 900) }))
      expect(drawn[0]!.args).toEqual([0, 0, 1600, 900, 0, 0, FULL_HD.width, FULL_HD.height])
    })
  })
})

/** The few graphics calls the projector makes, recorded. Textures are unique objects, so deletions can be matched. */
function fakeGl() {
  const created: object[] = []
  const deleted: object[] = []
  const program = {}
  const gl = {
    MAX_TEXTURE_SIZE: 'size',
    MAX_VIEWPORT_DIMS: 'dims',
    createShader: vi.fn(() => ({})),
    shaderSource: vi.fn(),
    compileShader: vi.fn(),
    createProgram: vi.fn(() => program),
    attachShader: vi.fn(),
    linkProgram: vi.fn(),
    getProgramParameter: vi.fn(() => true),
    deleteProgram: vi.fn(),
    useProgram: vi.fn(),
    getUniformLocation: vi.fn(() => ({})),
    uniform1i: vi.fn(),
    uniform1f: vi.fn(),
    uniform4f: vi.fn(),
    activeTexture: vi.fn(),
    bindTexture: vi.fn(),
    texParameteri: vi.fn(),
    texImage2D: vi.fn(),
    generateMipmap: vi.fn(),
    createTexture: vi.fn(() => {
      const texture = {}
      created.push(texture)
      return texture
    }),
    deleteTexture: vi.fn((texture: object) => {
      deleted.push(texture)
    }),
    drawArrays: vi.fn(),
    viewport: vi.fn(),
    getParameter: vi.fn((name: string) => (name === 'dims' ? new Int32Array([16384, 16384]) : 16384)),
  }
  return { gl, created, deleted, program }
}

/** A picture that, like a closed ImageBitmap, reports no size any more. */
function bigPicture(): ImageBitmap {
  const bitmap = { width: 7680, height: 4320, close() { this.width = 0; this.height = 0 } }
  return bitmap as unknown as ImageBitmap
}

const smallPicture = () => ({ width: 100, height: 100, close() {} }) as unknown as ImageBitmap

describe('the graphics projector', () => {
  it('lets go of three 8K pictures that were closed, although a closed picture says it has no size', () => {
    const { gl, created, deleted } = fakeGl()
    const projector = createProjector(canvasWith({ webgl2: gl }), CENTRED, () => {})!
    expect(projector.live).toBe(true)
    const big = [bigPicture(), bigPicture(), bigPicture()]
    projector.draw(viewWith({ first: big[0]!, second: big[1], sharp: big[2] }))
    for (const picture of big) picture.close()
    projector.draw(viewWith({ first: smallPicture(), second: smallPicture(), sharp: smallPicture() }))
    // The noise texture, the three in use and the one closed picture that still fits. Counted as empty, all seven would stay.
    expect(created.length - deleted.length).toBeLessThanOrEqual(5)
  })

  it('close() deletes the noise texture, every picture texture and the program', () => {
    const { gl, created, deleted, program } = fakeGl()
    const projector = createProjector(canvasWith({ webgl2: gl }), CENTRED, () => {})!
    projector.draw(viewWith({ first: bigPicture(), second: bigPicture(), sharp: bigPicture() }))
    projector.close()
    expect(deleted).toEqual(expect.arrayContaining(created))
    expect(gl.deleteProgram).toHaveBeenCalledWith(program)
  })
})
