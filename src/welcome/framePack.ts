// SPDX-License-Identifier: AGPL-3.0-only

/** One file holding every picture of the story. scripts/media/welcome/pack.py writes it. */
export interface PackHeader {
  /** How many pictures the whole story has. */
  count: number
  width: number
  height: number
  /** Story position and byte length of each picture, in the order they follow in the file. */
  frames: Array<[index: number, bytes: number]>
}

const MAGIC = 'K8SF'
const PREFIX_BYTES = 8
const MAX_HEADER_BYTES = 64 * 1024

function join(first: Uint8Array<ArrayBuffer>, second: Uint8Array): Uint8Array<ArrayBuffer> {
  const joined = new Uint8Array(first.length + second.length)
  joined.set(first)
  joined.set(second, first.length)
  return joined
}

function parseHeader(bytes: Uint8Array): PackHeader {
  const header = JSON.parse(new TextDecoder().decode(bytes)) as PackHeader
  const valid = Number.isInteger(header.count) && header.count > 0 && Array.isArray(header.frames)
    && header.frames.every(([index, size]) => index >= 0 && index < header.count && size > 0)
  if (!valid) throw new Error('The story file has a header this page cannot read.')
  return header
}

/**
 * Reads the pack while it downloads. The pictures arrive coarse to fine, a few across the whole
 * story first, so scrolling works long before the last one is here.
 */
export async function readFramePack(
  stream: ReadableStream<Uint8Array>,
  onHeader: (header: PackHeader) => void,
  onFrame: (index: number, picture: Blob) => void,
): Promise<void> {
  const reader = stream.getReader()
  let waiting = new Uint8Array(0)

  async function take(length: number): Promise<Uint8Array<ArrayBuffer>> {
    while (waiting.length < length) {
      const { value, done } = await reader.read()
      if (done) throw new Error('The story file ended early.')
      waiting = join(waiting, value)
    }
    const taken = waiting.slice(0, length)
    waiting = waiting.subarray(length)
    return taken
  }

  const prefix = await take(PREFIX_BYTES)
  const headerBytes = new DataView(prefix.buffer).getUint32(MAGIC.length, true)
  if (new TextDecoder().decode(prefix.subarray(0, MAGIC.length)) !== MAGIC || headerBytes > MAX_HEADER_BYTES) {
    throw new Error('This is not a story file.')
  }
  const header = parseHeader(await take(headerBytes))
  onHeader(header)
  for (const [index, bytes] of header.frames) {
    onFrame(index, new Blob([await take(bytes)], { type: 'image/webp' }))
  }
}
