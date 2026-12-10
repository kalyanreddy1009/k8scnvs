// SPDX-License-Identifier: AGPL-3.0-only
import { deflateSync, inflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { crc32, decodePng, dedupeFrames, downscale, encodeApng, parseChunks } from './apng.mjs'

function solid(width, height, [r, g, b, a]) {
  const rgba = Buffer.alloc(width * height * 4)
  for (let i = 0; i < width * height; i += 1) rgba.set([r, g, b, a], i * 4)
  return rgba
}

function withPixel(base, width, x, y, color) {
  const copy = Buffer.from(base)
  copy.set(color, (y * width + x) * 4)
  return copy
}

function makePng(width, height, filterType, colorType = 6) {
  const bpp = colorType === 6 ? 4 : 3
  const stride = width * bpp
  const pixels = Buffer.alloc(stride * height)
  for (let i = 0; i < pixels.length; i += 1) pixels[i] = (i * 37 + 11) & 0xff
  const raw = Buffer.alloc((stride + 1) * height)
  const paeth = (a, b, c) => {
    const p = a + b - c
    const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c)
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
  }
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = filterType
    for (let x = 0; x < stride; x += 1) {
      const left = x >= bpp ? pixels[y * stride + x - bpp] : 0
      const up = y > 0 ? pixels[(y - 1) * stride + x] : 0
      const upLeft = y > 0 && x >= bpp ? pixels[(y - 1) * stride + x - bpp] : 0
      const predictor = [0, left, up, (left + up) >> 1, paeth(left, up, upLeft)][filterType]
      raw[y * (stride + 1) + 1 + x] = (pixels[y * stride + x] - predictor) & 0xff
    }
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = colorType
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ])
  return { png, pixels }
}

describe('crc32', () => {
  it('matches the standard check value', () => {
    expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926)
  })
})

describe('encodeApng', () => {
  const width = 4
  const height = 3
  const first = solid(width, height, [10, 20, 30, 255])
  const second = withPixel(first, width, 2, 1, [200, 100, 50, 255])
  const third = withPixel(second, width, 3, 2, [1, 2, 3, 255])
  const png = encodeApng([
    { rgba: first, width, height, delayMs: 100 },
    { rgba: second, width, height, delayMs: 200 },
    { rgba: third, width, height, delayMs: 300 },
  ], { loops: 0 })
  const chunks = parseChunks(png)

  it('emits the required chunk sequence with valid CRCs', () => {
    expect(chunks.map((c) => c.type)).toEqual(['IHDR', 'acTL', 'fcTL', 'IDAT', 'fcTL', 'fdAT', 'fcTL', 'fdAT', 'IEND'])
    expect(chunks.every((c) => c.crcValid)).toBe(true)
  })

  it('records the frame count and loop count in acTL', () => {
    const actl = chunks.find((c) => c.type === 'acTL').data
    expect(actl.readUInt32BE(0)).toBe(3)
    expect(actl.readUInt32BE(4)).toBe(0)
  })

  it('numbers fcTL and fdAT chunks consecutively from zero', () => {
    const sequences = chunks.filter((c) => c.type === 'fcTL' || c.type === 'fdAT').map((c) => c.data.readUInt32BE(0))
    expect(sequences).toEqual([0, 1, 2, 3, 4])
  })

  it('stores only the changed region for later frames', () => {
    const [, f2, f3] = chunks.filter((c) => c.type === 'fcTL').map((c) => c.data)
    const region = (d) => [d.readUInt32BE(12), d.readUInt32BE(16), d.readUInt32BE(4), d.readUInt32BE(8)]
    expect(region(f2)).toEqual([2, 1, 1, 1])
    expect(region(f3)).toEqual([3, 2, 1, 1])
    expect(f2.readUInt16BE(20)).toBe(200)
  })

  it('round-trips frame 1 through zlib.inflateSync', () => {
    const idat = chunks.find((c) => c.type === 'IDAT').data
    const raw = inflateSync(idat)
    const stride = width * 4
    expect(raw.length).toBe((stride + 1) * height)
    const out = Buffer.alloc(stride * height)
    for (let y = 0; y < height; y += 1) {
      const type = raw[y * (stride + 1)]
      for (let x = 0; x < stride; x += 1) {
        const left = x >= 4 ? out[y * stride + x - 4] : 0
        const up = y > 0 ? out[(y - 1) * stride + x] : 0
        const predictor = type === 1 ? left : type === 2 ? up : 0
        out[y * stride + x] = (raw[y * (stride + 1) + 1 + x] + predictor) & 0xff
      }
    }
    expect(Buffer.compare(out, first)).toBe(0)
  })

  it('merges identical consecutive frames', () => {
    const merged = dedupeFrames([
      { rgba: first, width, height, delayMs: 100 },
      { rgba: Buffer.from(first), width, height, delayMs: 150 },
    ])
    expect(merged).toHaveLength(1)
    expect(merged[0].delayMs).toBe(250)
  })
})

describe('decodePng', () => {
  for (const filterType of [0, 1, 2, 3, 4]) {
    it(`unfilters filter type ${filterType}`, () => {
      const { png, pixels } = makePng(7, 5, filterType)
      const decoded = decodePng(png)
      expect(decoded.width).toBe(7)
      expect(decoded.height).toBe(5)
      expect(Buffer.compare(decoded.rgba, pixels)).toBe(0)
    })
  }

  it('expands RGB to RGBA', () => {
    const { png, pixels } = makePng(3, 2, 4, 2)
    const decoded = decodePng(png)
    expect([...decoded.rgba.subarray(0, 4)]).toEqual([pixels[0], pixels[1], pixels[2], 255])
  })

  it('decodes what encodeApng wrote as a still first frame', () => {
    const rgba = withPixel(solid(5, 4, [9, 8, 7, 255]), 5, 1, 1, [255, 0, 0, 255])
    const apng = encodeApng([{ rgba, width: 5, height: 4, delayMs: 50 }])
    expect(Buffer.compare(decodePng(apng).rgba, rgba)).toBe(0)
  })
})

describe('downscale', () => {
  it('averages colours and keeps the aspect ratio', () => {
    const result = downscale(solid(8, 4, [100, 150, 200, 255]), 8, 4, 4)
    expect([result.width, result.height]).toEqual([4, 2])
    expect([...result.rgba.subarray(0, 4)]).toEqual([100, 150, 200, 255])
  })
})
