// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vitest'
import { readFramePack } from './framePack'
import type { PackHeader } from './framePack'

const encoder = new TextEncoder()

function makePack(header: unknown, body: Uint8Array, magic = 'K8SF'): Uint8Array {
  const json = encoder.encode(JSON.stringify(header))
  const bytes = new Uint8Array(8 + json.length + body.length)
  bytes.set(encoder.encode(magic))
  new DataView(bytes.buffer).setUint32(4, json.length, true)
  bytes.set(json, 8)
  bytes.set(body, 8 + json.length)
  return bytes
}

function inPieces(bytes: Uint8Array, size: number): ReadableStream<Uint8Array> {
  let position = 0
  return new ReadableStream({
    pull(controller) {
      if (position >= bytes.length) return controller.close()
      controller.enqueue(bytes.slice(position, position + size))
      position += size
    },
  })
}

const header: PackHeader = { type: 'image/avif', count: 3, width: 16, height: 9, frames: [[0, 3], [2, 1], [1, 4]] }
const body = new Uint8Array([1, 2, 3, 9, 4, 5, 6, 7])

async function read(stream: ReadableStream<Uint8Array>) {
  const headers: PackHeader[] = []
  const pictures: Array<{ index: number; blob: Blob }> = []
  await readFramePack(stream, (value) => headers.push(value), (index, blob) => pictures.push({ index, blob }))
  const contents = await Promise.all(pictures.map(async ({ index, blob }) => [index, [...new Uint8Array(await blob.arrayBuffer())]]))
  return { headers, contents, types: pictures.map(({ blob }) => blob.type) }
}

describe('readFramePack', () => {
  it.each([1, 5, 4096])('reads every picture when the download arrives %i bytes at a time', async (size) => {
    const { headers, contents, types } = await read(inPieces(makePack(header, body), size))
    expect(headers).toEqual([header])
    expect(contents).toEqual([[0, [1, 2, 3]], [2, [9]], [1, [4, 5, 6, 7]]])
    expect(new Set(types)).toEqual(new Set(['image/avif']))
  })

  it('reports a download that ends early', async () => {
    const bytes = makePack(header, body)
    await expect(read(inPieces(bytes.slice(0, -2), 64))).rejects.toThrow('ended early')
  })

  it('refuses something that is not a film file, such as a web page', async () => {
    await expect(read(inPieces(encoder.encode('<!doctype html><title>Not found</title>'), 64))).rejects.toThrow('not a film file')
  })

  it.each([
    ['a picture outside the shot', { ...header, frames: [[3, 8]] }],
    ['an empty picture', { ...header, frames: [[0, 0]] }],
    ['no pictures', { ...header, count: 0, frames: [] }],
    ['something that is not a picture', { ...header, type: 'text/html' }],
  ])('refuses a header with %s', async (_case, wrong) => {
    await expect(read(inPieces(makePack(wrong, body), 64))).rejects.toThrow('cannot read')
  })

  it.each([
    ['a fractional frame number', { ...header, frames: [[0.5, 3]] }],
    ['a fractional picture length', { ...header, frames: [[0, 2.5]] }],
    ['a picture above 16 MB', { ...header, frames: [[0, 16 * 1024 * 1024 + 1]] }],
  ])('refuses a header with %s', async (_case, wrong) => {
    await expect(read(inPieces(makePack(wrong, body), 64))).rejects.toThrow('cannot read')
  })

  it('cancels the download when the file is refused', async () => {
    const cancel = vi.fn()
    const bytes = makePack({ ...header, frames: [[0.5, 3]] }, body)
    const stream = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(bytes) },
      cancel,
    })
    await expect(readFramePack(stream, () => {}, () => {})).rejects.toThrow('cannot read')
    expect(cancel).toHaveBeenCalledTimes(1)
  })
})
