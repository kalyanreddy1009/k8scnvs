// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { createJpegPdf } from './pdf'

describe('single-page JPEG PDF export', () => {
  it('writes intact image bytes and byte-accurate xref offsets', () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02, 0x80, 0xff, 0xd9])
    const bytes = createJpegPdf(jpeg, 320, 200)
    const text = new TextDecoder('latin1').decode(bytes)

    expect(text.startsWith('%PDF-1.4')).toBe(true)
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true)
    expect(text).toContain('/Type /Page')
    expect(text).toContain('/Subtype /Image')
    expect(text).toContain('/Filter /DCTDecode')
    expect(text).toContain('/MediaBox [0 0 320 200]')

    const imageStart = bytes.findIndex((value, index) => value === 0xff && bytes[index + 1] === 0xd8)
    expect(imageStart).toBeGreaterThan(0)
    expect(Array.from(bytes.slice(imageStart, imageStart + jpeg.length))).toEqual(Array.from(jpeg))

    const offsets = [...text.matchAll(/(\d{10}) 00000 n/g)].map((match) => Number(match[1]))
    expect(offsets).toHaveLength(5)
    for (const [index, offset] of offsets.entries()) {
      expect(text.slice(offset, offset + 20)).toContain(`${index + 1} 0 obj`)
    }
  })
})
