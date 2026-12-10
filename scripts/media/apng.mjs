// SPDX-License-Identifier: AGPL-3.0-only
// Dependency-free PNG decoder and APNG encoder built on node:zlib.
import { deflateSync, inflateSync } from 'node:zlib'

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const CHANNELS = 4
const MAX_UINT16 = 65535

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

export function crc32(buffer) {
  let crc = 0xffffffff
  for (let i = 0; i < buffer.length; i += 1) crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const out = Buffer.alloc(body.length + 8)
  out.writeUInt32BE(data.length, 0)
  body.copy(out, 4)
  out.writeUInt32BE(crc32(body), body.length + 4)
  return out
}

function paeth(a, b, c) {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  return pb <= pc ? b : c
}

/** Reverse PNG scanline filtering in place semantics: returns a new unfiltered buffer. */
function unfilter(raw, width, height, bpp) {
  const stride = width * bpp
  const out = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y += 1) {
    const type = raw[y * (stride + 1)]
    const src = y * (stride + 1) + 1
    const dst = y * stride
    for (let x = 0; x < stride; x += 1) {
      const left = x >= bpp ? out[dst + x - bpp] : 0
      const up = y > 0 ? out[dst - stride + x] : 0
      const upLeft = y > 0 && x >= bpp ? out[dst - stride + x - bpp] : 0
      let predictor
      switch (type) {
        case 0: predictor = 0; break
        case 1: predictor = left; break
        case 2: predictor = up; break
        case 3: predictor = (left + up) >> 1; break
        case 4: predictor = paeth(left, up, upLeft); break
        default: throw new Error(`Unsupported PNG filter type ${type}`)
      }
      out[dst + x] = (raw[src + x] + predictor) & 0xff
    }
  }
  return out
}

/** Decode an 8-bit, non-interlaced RGB, RGBA, gray or gray+alpha PNG into RGBA. */
export function decodePng(png) {
  if (!PNG_SIGNATURE.equals(png.subarray(0, 8))) throw new Error('Not a PNG file')
  let offset = 8
  let header
  let palette
  const data = []
  while (offset < png.length) {
    const length = png.readUInt32BE(offset)
    const type = png.toString('ascii', offset + 4, offset + 8)
    const body = png.subarray(offset + 8, offset + 8 + length)
    if (type === 'IHDR') header = body
    else if (type === 'PLTE') palette = body
    else if (type === 'IDAT') data.push(body)
    else if (type === 'IEND') break
    offset += length + 12
  }
  if (!header) throw new Error('PNG has no IHDR')
  const width = header.readUInt32BE(0)
  const height = header.readUInt32BE(4)
  const depth = header[8]
  const colorType = header[9]
  if (depth !== 8 || header[12] !== 0) throw new Error('Only 8-bit non-interlaced PNG is supported')
  const bpp = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType]
  if (!bpp) throw new Error(`Unsupported PNG colour type ${colorType}`)
  const pixels = unfilter(inflateSync(Buffer.concat(data)), width, height, bpp)
  if (colorType === 6) return { rgba: pixels, width, height }
  const rgba = Buffer.alloc(width * height * 4)
  for (let i = 0; i < width * height; i += 1) {
    const s = i * bpp
    const d = i * 4
    if (colorType === 2) { rgba[d] = pixels[s]; rgba[d + 1] = pixels[s + 1]; rgba[d + 2] = pixels[s + 2]; rgba[d + 3] = 255 }
    else if (colorType === 0) { rgba[d] = rgba[d + 1] = rgba[d + 2] = pixels[s]; rgba[d + 3] = 255 }
    else if (colorType === 4) { rgba[d] = rgba[d + 1] = rgba[d + 2] = pixels[s]; rgba[d + 3] = pixels[s + 1] }
    else {
      if (!palette) throw new Error('Indexed PNG has no PLTE')
      const p = pixels[s] * 3
      rgba[d] = palette[p]; rgba[d + 1] = palette[p + 1]; rgba[d + 2] = palette[p + 2]; rgba[d + 3] = 255
    }
  }
  return { rgba, width, height }
}

/** Filter RGBA rows choosing, per row, the cheapest of filters 0 (None), 1 (Sub) and 2 (Up). */
function filterRows(rgba, width, height) {
  const stride = width * CHANNELS
  const out = Buffer.alloc((stride + 1) * height)
  const sub = Buffer.alloc(stride)
  const up = Buffer.alloc(stride)
  const cost = (row) => {
    let sum = 0
    for (let i = 0; i < row.length; i += 1) sum += row[i] < 128 ? row[i] : 256 - row[i]
    return sum
  }
  for (let y = 0; y < height; y += 1) {
    const row = rgba.subarray(y * stride, (y + 1) * stride)
    for (let x = 0; x < stride; x += 1) {
      sub[x] = (row[x] - (x >= CHANNELS ? row[x - CHANNELS] : 0)) & 0xff
      up[x] = (row[x] - (y > 0 ? rgba[(y - 1) * stride + x] : 0)) & 0xff
    }
    const candidates = [[0, row], [1, sub], [2, up]]
    let best = candidates[0]
    let bestCost = cost(row)
    for (const candidate of candidates.slice(1)) {
      const c = cost(candidate[1])
      if (c < bestCost) { best = candidate; bestCost = c }
    }
    out[y * (stride + 1)] = best[0]
    best[1].copy(out, y * (stride + 1) + 1)
  }
  return out
}

function crop(rgba, width, rect) {
  const out = Buffer.alloc(rect.w * rect.h * CHANNELS)
  for (let y = 0; y < rect.h; y += 1) {
    const start = ((rect.y + y) * width + rect.x) * CHANNELS
    Buffer.from(rgba.buffer, rgba.byteOffset + start, rect.w * CHANNELS).copy(out, y * rect.w * CHANNELS)
  }
  return out
}

/** Bounding box of pixels that differ, or null when identical. */
export function diffRect(previous, current, width, height) {
  let minX = width, minY = height, maxX = -1, maxY = -1
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * width * CHANNELS
    for (let x = 0; x < width; x += 1) {
      const i = rowStart + x * CHANNELS
      if (previous[i] !== current[i] || previous[i + 1] !== current[i + 1] ||
          previous[i + 2] !== current[i + 2] || previous[i + 3] !== current[i + 3]) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  return maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 }
}

/** Merge consecutive identical frames by adding their delays. */
export function dedupeFrames(frames) {
  const out = []
  for (const frame of frames) {
    const last = out[out.length - 1]
    if (last && last.width === frame.width && last.height === frame.height &&
        Buffer.compare(Buffer.from(last.rgba.buffer, last.rgba.byteOffset, last.rgba.length),
          Buffer.from(frame.rgba.buffer, frame.rgba.byteOffset, frame.rgba.length)) === 0) {
      out[out.length - 1] = { ...last, delayMs: last.delayMs + frame.delayMs }
    } else out.push({ ...frame })
  }
  return out
}

function fcTL(sequence, rect, delayMs) {
  const data = Buffer.alloc(26)
  data.writeUInt32BE(sequence, 0)
  data.writeUInt32BE(rect.w, 4)
  data.writeUInt32BE(rect.h, 8)
  data.writeUInt32BE(rect.x, 12)
  data.writeUInt32BE(rect.y, 16)
  data.writeUInt16BE(Math.min(MAX_UINT16, Math.max(1, Math.round(delayMs))), 20)
  data.writeUInt16BE(1000, 22)
  data[24] = 0 // dispose_op NONE
  data[25] = 0 // blend_op SOURCE
  return chunk('fcTL', data)
}

/**
 * Encode frames as an APNG. Frames after the first store only the changed sub-rectangle.
 * Identical consecutive frames are merged into one longer frame.
 */
export function encodeApng(inputFrames, { loops = 0 } = {}) {
  const frames = dedupeFrames(inputFrames)
  if (frames.length === 0) throw new Error('encodeApng needs at least one frame')
  const { width, height } = frames[0]
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 6
  const animation = Buffer.alloc(8)
  animation.writeUInt32BE(frames.length, 0)
  animation.writeUInt32BE(loops, 4)
  const parts = [PNG_SIGNATURE, chunk('IHDR', header), chunk('acTL', animation)]
  let sequence = 0
  frames.forEach((frame, index) => {
    if (frame.width !== width || frame.height !== height) throw new Error('All frames must share one size')
    const rgba = Buffer.from(frame.rgba.buffer, frame.rgba.byteOffset, frame.rgba.length)
    const rect = index === 0 ? { x: 0, y: 0, w: width, h: height }
      : diffRect(frames[index - 1].rgba, frame.rgba, width, height)
    if (!rect) throw new Error('Unreachable: identical frames were merged')
    const region = index === 0 ? rgba : crop(rgba, width, rect)
    const compressed = deflateSync(filterRows(region, rect.w, rect.h), { level: 9 })
    parts.push(fcTL(sequence, rect, frame.delayMs))
    sequence += 1
    if (index === 0) parts.push(chunk('IDAT', compressed))
    else {
      const sequenceBytes = Buffer.alloc(4)
      sequenceBytes.writeUInt32BE(sequence, 0)
      sequence += 1
      parts.push(chunk('fdAT', Buffer.concat([sequenceBytes, compressed])))
    }
  })
  parts.push(chunk('IEND', Buffer.alloc(0)))
  return Buffer.concat(parts)
}

/** Parse a PNG/APNG into its chunk list, verifying every CRC. */
export function parseChunks(png) {
  if (!PNG_SIGNATURE.equals(png.subarray(0, 8))) throw new Error('Not a PNG file')
  const chunks = []
  let offset = 8
  while (offset < png.length) {
    const length = png.readUInt32BE(offset)
    const type = png.toString('ascii', offset + 4, offset + 8)
    const data = png.subarray(offset + 8, offset + 8 + length)
    const stored = png.readUInt32BE(offset + 8 + length)
    const valid = crc32(png.subarray(offset + 4, offset + 8 + length)) === stored
    chunks.push({ type, data, crcValid: valid })
    offset += length + 12
  }
  return chunks
}

/**
 * Area-average downscale to a target width, preserving aspect ratio.
 * Averages every source pixel that overlaps a destination pixel, weighted by overlap.
 */
export function downscale(rgba, width, height, targetWidth) {
  if (targetWidth >= width) return { rgba: Buffer.from(rgba), width, height }
  const targetHeight = Math.round((height * targetWidth) / width)
  const xScale = width / targetWidth
  const yScale = height / targetHeight
  const out = Buffer.alloc(targetWidth * targetHeight * CHANNELS)
  for (let ty = 0; ty < targetHeight; ty += 1) {
    const y0 = ty * yScale
    const y1 = y0 + yScale
    for (let tx = 0; tx < targetWidth; tx += 1) {
      const x0 = tx * xScale
      const x1 = x0 + xScale
      let r = 0, g = 0, b = 0, a = 0, total = 0
      for (let sy = Math.floor(y0); sy < Math.min(height, Math.ceil(y1)); sy += 1) {
        const wy = Math.min(sy + 1, y1) - Math.max(sy, y0)
        for (let sx = Math.floor(x0); sx < Math.min(width, Math.ceil(x1)); sx += 1) {
          const weight = wy * (Math.min(sx + 1, x1) - Math.max(sx, x0))
          const i = (sy * width + sx) * CHANNELS
          r += rgba[i] * weight; g += rgba[i + 1] * weight; b += rgba[i + 2] * weight; a += rgba[i + 3] * weight
          total += weight
        }
      }
      const o = (ty * targetWidth + tx) * CHANNELS
      out[o] = Math.round(r / total); out[o + 1] = Math.round(g / total)
      out[o + 2] = Math.round(b / total); out[o + 3] = Math.round(a / total)
    }
  }
  return { rgba: out, width: targetWidth, height: targetHeight }
}
