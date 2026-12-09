// SPDX-License-Identifier: AGPL-3.0-only
const encoder = new TextEncoder()

export function createJpegPdf(jpeg: Uint8Array, imageWidth: number, imageHeight: number): Uint8Array {
  if (imageWidth <= 0 || imageHeight <= 0) throw new Error('PDF image dimensions must be positive.')
  const scale = Math.min(842 / imageWidth, 595 / imageHeight, 1)
  const width = Math.round(imageWidth * scale * 100) / 100
  const height = Math.round(imageHeight * scale * 100) / 100
  const content = `q\n${width} 0 0 ${height} 0 0 cm\n/Im0 Do\nQ\n`
  const contentBytes = encoder.encode(content)
  const chunks: Uint8Array[] = []
  const offsets: number[] = []
  let length = 0
  const add = (value: string | Uint8Array) => {
    const bytes = typeof value === 'string' ? encoder.encode(value) : value
    chunks.push(bytes)
    length += bytes.byteLength
  }
  const object = (id: number, write: () => void) => {
    offsets[id - 1] = length
    add(`${id} 0 obj\n`)
    write()
    add('\nendobj\n')
  }

  add('%PDF-1.4\n%k8scnvs\n')
  object(1, () => add('<< /Type /Catalog /Pages 2 0 R >>'))
  object(2, () => add('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'))
  object(3, () => add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`))
  object(4, () => {
    add(`<< /Type /XObject /Subtype /Image /Width ${imageWidth} /Height ${imageHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.byteLength} >>\nstream\n`)
    add(jpeg)
    add('\nendstream')
  })
  object(5, () => {
    add(`<< /Length ${contentBytes.byteLength} >>\nstream\n`)
    add(contentBytes)
    add('endstream')
  })

  const xrefOffset = length
  add(`xref\n0 6\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}`)
  add(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`)

  const result = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    result.set(chunk, offset)
    offset += chunk.byteLength
  }
  return result
}
