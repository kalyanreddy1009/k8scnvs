// SPDX-License-Identifier: AGPL-3.0-only
import { AsyncUnzipInflate, Gunzip, Unzip } from 'fflate'
import type { UnzipFile } from 'fflate'
import { parse } from 'yaml'

export interface RenderInputFile {
  path: string
  source: string
}

const MAX_ARCHIVE_BYTES = 10 * 1024 * 1024
const MAX_ENTRIES = 200
const MAX_FILE_BYTES = 1024 * 1024
const MAX_TOTAL_BYTES = 8 * 1024 * 1024
const MAX_TAR_STREAM_BYTES = 16 * 1024 * 1024
const MAX_COMPRESSION_RATIO = 200
const MAX_PATH_DEPTH = 10
// Four packed chart levels bound recursion while allowing dependencies of dependencies.
const MAX_PACKED_DEPTH = 4
const MAX_TAR_HEADERS = MAX_ENTRIES * 4
const CHUNK_BYTES = 256

type VirtualEntry = {
  path: string
  data?: Uint8Array
}

type Budget = {
  entries: number
  headers: number
  totalBytes: number
  paths: Set<string>
}

type CurrentTarEntry = {
  kind: 'file' | 'pax' | 'longname' | 'metadata'
  path: string
  remaining: number
  padding: number
  included: boolean
  chunks: Uint8Array[]
  length: number
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function validatedPath(name: string): string {
  if (name.includes('\0')) throw new Error('path contains a null byte.')
  const portable = name.replace(/\\/g, '/')
  if (portable.startsWith('//')) throw new Error(`${name}: UNC paths are not allowed.`)
  if (portable.startsWith('/')) throw new Error(`${name}: absolute paths are not allowed.`)
  if (/^[a-zA-Z]:/.test(portable)) throw new Error(`${name}: drive paths are not allowed.`)
  const segments = portable.split('/')
  if (segments.some((segment) => segment === '..')) {
    throw new Error(`${name}: path traversal is not allowed.`)
  }
  const meaningful = segments.filter((segment) => segment !== '' && segment !== '.')
  if (meaningful.length === 0) throw new Error(`${name}: empty paths are not allowed.`)
  if (meaningful.length > MAX_PATH_DEPTH) {
    throw new Error(`${name}: path nesting exceeds ${MAX_PATH_DEPTH} segments.`)
  }
  return meaningful.join('/')
}

function isPackedArchive(path: string): boolean {
  return /\.(?:tgz|tar\.gz)$/i.test(path)
}

function isPackedDependency(path: string): boolean {
  if (!isPackedArchive(path)) return false
  const segments = path.split('/')
  if (segments.length < 2 || segments[segments.length - 2] !== 'charts') {
    throw new Error(`${path}: packed archives outside charts/ are not allowed.`)
  }
  return true
}

function isRenderSource(path: string): boolean {
  if (isPackedDependency(path)) return true
  const segments = path.split('/')
  const base = segments[segments.length - 1]
  if (segments.slice(0, -1).includes('templates')) return true
  if (!base.includes('.') || base === '.helmignore') return true
  if (/\.(?:ya?ml|json|tpl|txt|text|md|conf|env|properties|cfg|ini)$/i.test(base)) return true
  return base === 'Chart.lock' || base.toLowerCase() === 'kustomization'
}

function countEntry(budget: Budget, label: string): void {
  budget.entries += 1
  if (budget.entries > MAX_ENTRIES) throw new Error(`${label}: entry count exceeds ${MAX_ENTRIES}.`)
}

function addTotalBytes(budget: Budget, path: string, amount: number): void {
  budget.totalBytes += amount
  if (budget.totalBytes > MAX_TOTAL_BYTES) {
    throw new Error(`${path}: total uncompressed source exceeds 8 MiB.`)
  }
}

function claimPath(budget: Budget, path: string): void {
  if (budget.paths.has(path)) throw new Error(`${path}: expanded path collision or duplicate path.`)
  budget.paths.add(path)
}

function concat(chunks: Uint8Array[], length: number): Uint8Array {
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

function decode(bytes: Uint8Array, path: string): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new Error(`${path}: render source must be valid UTF-8.`)
  }
}

function tarString(block: Uint8Array, offset: number, length: number): string {
  const bytes = block.subarray(offset, offset + length)
  const end = bytes.indexOf(0)
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, end < 0 ? bytes.length : end))
}

function tarNumber(block: Uint8Array, offset: number, length: number, label: string): number {
  const raw = tarString(block, offset, length).trim()
  if (!/^[0-7]+$/.test(raw || '0')) throw new Error(`${label}: invalid tar numeric field.`)
  const value = Number.parseInt(raw || '0', 8)
  if (!Number.isSafeInteger(value)) throw new Error(`${label}: tar numeric field is too large.`)
  return value
}

function verifyTarChecksum(block: Uint8Array, label: string): void {
  const expected = tarNumber(block, 148, 8, label)
  let actual = 0
  for (let index = 0; index < block.length; index += 1) {
    actual += index >= 148 && index < 156 ? 32 : block[index]
  }
  if (actual !== expected) throw new Error(`${label}: tar header checksum mismatch.`)
}

function parsePax(data: Uint8Array, label: string): { path?: string; size?: number } {
  const result: { path?: string; size?: number } = {}
  let offset = 0
  while (offset < data.byteLength) {
    let space = offset
    while (space < data.byteLength && data[space] !== 32) space += 1
    if (space === data.byteLength) throw new Error(`${label}: malformed PAX record length.`)
    const lengthText = new TextDecoder('ascii').decode(data.subarray(offset, space))
    if (!/^[1-9][0-9]*$/.test(lengthText)) throw new Error(`${label}: malformed PAX record length.`)
    const length = Number(lengthText)
    const end = offset + length
    if (!Number.isSafeInteger(end) || end > data.byteLength || space >= end) {
      throw new Error(`${label}: malformed PAX record length.`)
    }
    const record = data.subarray(space + 1, end)
    if (record[record.length - 1] !== 10) throw new Error(`${label}: malformed PAX record ending.`)
    const equals = record.indexOf(61)
    if (equals < 1) throw new Error(`${label}: malformed PAX record.`)
    const key = new TextDecoder('utf-8', { fatal: true }).decode(record.subarray(0, equals))
    const value = new TextDecoder('utf-8', { fatal: true }).decode(record.subarray(equals + 1, -1))
    if (key === 'path') result.path = value
    if (key === 'size') {
      if (!/^[0-9]+$/.test(value)) throw new Error(`${label}: malformed PAX file size.`)
      result.size = Number(value)
      if (!Number.isSafeInteger(result.size)) throw new Error(`${label}: PAX file size is too large.`)
    }
    offset = end
  }
  return result
}

class TarParser {
  readonly entries: VirtualEntry[] = []
  private readonly names = new Set<string>()
  private header = new Uint8Array()
  private current: CurrentTarEntry | undefined
  private padding = 0
  private zeroBlocks = 0
  private paxPath: string | undefined
  private paxSize: number | undefined
  private longName: string | undefined
  private finished = false

  constructor(private readonly budget: Budget, private readonly label: string) {}

  push(chunk: Uint8Array): void {
    if (this.finished) throw new Error(`${this.label}: data followed the end of the tar stream.`)
    let offset = 0
    while (offset < chunk.byteLength) {
      if (this.padding > 0) {
        const taken = Math.min(this.padding, chunk.byteLength - offset)
        this.padding -= taken
        offset += taken
        continue
      }
      if (this.current) {
        const current = this.current
        const taken = Math.min(current.remaining, chunk.byteLength - offset)
        if (taken > 0) {
          const bytes = chunk.subarray(offset, offset + taken)
          current.length += taken
          if (current.length > MAX_FILE_BYTES) {
            throw new Error(`${current.path || this.label}: individual file size exceeds 1 MiB during decompression.`)
          }
          if (current.kind === 'file') addTotalBytes(this.budget, current.path, taken)
          if (current.included) current.chunks.push(bytes.slice())
          current.remaining -= taken
          offset += taken
        }
        if (current.remaining === 0) {
          this.completeCurrent(current)
          this.current = undefined
          this.padding = current.padding
        }
        continue
      }

      const needed = 512 - this.header.byteLength
      const taken = Math.min(needed, chunk.byteLength - offset)
      if (taken > 0) {
        const next = new Uint8Array(this.header.byteLength + taken)
        next.set(this.header)
        next.set(chunk.subarray(offset, offset + taken), this.header.byteLength)
        this.header = next
        offset += taken
      }
      if (this.header.byteLength < 512) break
      const block = this.header
      this.header = new Uint8Array()
      if (block.every((byte) => byte === 0)) {
        this.zeroBlocks += 1
        continue
      }
      this.zeroBlocks = 0
      this.openEntry(block)
    }
  }

  finish(): void {
    if (this.finished) return
    this.finished = true
    if (this.header.byteLength || this.current || this.padding || this.paxPath !== undefined || this.longName !== undefined) {
      throw new Error(`${this.label}: truncated tar archive.`)
    }
    if (this.zeroBlocks < 2) throw new Error(`${this.label}: tar archive has no complete end marker.`)
  }

  private openEntry(block: Uint8Array): void {
    verifyTarChecksum(block, this.label)
    this.budget.headers += 1
    if (this.budget.headers > MAX_TAR_HEADERS) throw new Error(`${this.label}: too many tar metadata headers.`)
    const headerName = tarString(block, 0, 100)
    const prefix = tarString(block, 345, 155)
    const headerPath = prefix ? `${prefix}/${headerName}` : headerName
    const headerSize = tarNumber(block, 124, 12, headerPath || this.label)
    const type = String.fromCharCode(block[156])
    const padding = (512 - (headerSize % 512)) % 512

    if (type === 'x' || type === 'g' || type === 'L' || type === 'K') {
      if (type === 'K') throw new Error(`${this.label}: GNU long link entries are not allowed.`)
      this.current = {
        kind: type === 'x' ? 'pax' : type === 'L' ? 'longname' : 'metadata',
        path: `${this.label} metadata`,
        remaining: headerSize,
        padding,
        included: type !== 'g',
        chunks: [],
        length: 0,
      }
      return
    }

    countEntry(this.budget, headerPath || this.label)
    if (type === '1' || type === '2') throw new Error(`${headerPath}: symbolic and hard link entries are not allowed.`)
    if (type !== '0' && type !== '\0' && type !== '5') {
      throw new Error(`${headerPath}: special tar entries are not allowed.`)
    }

    const path = validatedPath(this.paxPath ?? this.longName ?? headerPath)
    const size = this.paxSize ?? headerSize
    this.paxPath = undefined
    this.paxSize = undefined
    this.longName = undefined
    if (type === '5') {
      this.current = {
        kind: 'metadata', path, remaining: size, padding: (512 - (size % 512)) % 512,
        included: false, chunks: [], length: 0,
      }
      return
    }
    if (this.names.has(path)) throw new Error(`${path}: duplicate archive path.`)
    this.names.add(path)
    const included = isRenderSource(path)
    this.current = {
      kind: 'file', path, remaining: size, padding: (512 - (size % 512)) % 512,
      included, chunks: [], length: 0,
    }
  }

  private completeCurrent(current: CurrentTarEntry): void {
    if (current.kind === 'file') {
      this.entries.push({
        path: current.path,
        data: current.included ? concat(current.chunks, current.length) : undefined,
      })
      return
    }
    if (current.kind === 'pax') {
      const pax = parsePax(concat(current.chunks, current.length), this.label)
      this.paxPath = pax.path
      this.paxSize = pax.size
    } else if (current.kind === 'longname') {
      const bytes = concat(current.chunks, current.length)
      let end = bytes.length
      while (end > 0 && bytes[end - 1] === 0) end -= 1
      this.longName = decode(bytes.subarray(0, end), `${this.label} GNU longname`)
    }
  }
}

function readTar(data: Uint8Array, budget: Budget, label: string): VirtualEntry[] {
  const parser = new TarParser(budget, label)
  try {
    parser.push(data)
    parser.finish()
    return parser.entries
  } catch (error) {
    throw new Error(`${label}: ${errorMessage(error)}`, { cause: error })
  }
}

function readTgz(data: Uint8Array, budget: Budget, label: string): VirtualEntry[] {
  if (data.byteLength > MAX_ARCHIVE_BYTES) throw new Error(`${label}: compressed input exceeds 10 MiB.`)
  const parser = new TarParser(budget, label)
  let compressedBytesFed = 0
  let inflatedBytes = 0
  let finished = false
  try {
    const gunzip = new Gunzip((chunk, final) => {
      inflatedBytes += chunk.byteLength
      if (inflatedBytes > MAX_TAR_STREAM_BYTES) {
        throw new Error('inflated tar stream exceeds 16 MiB.')
      }
      if (inflatedBytes > Math.max(1, compressedBytesFed) * MAX_COMPRESSION_RATIO) {
        throw new Error(`${label}: compression ratio exceeds ${MAX_COMPRESSION_RATIO}:1 during decompression.`)
      }
      parser.push(chunk)
      if (final) {
        parser.finish()
        finished = true
      }
    })
    for (let offset = 0; offset < data.byteLength; offset += CHUNK_BYTES) {
      const end = Math.min(data.byteLength, offset + CHUNK_BYTES)
      compressedBytesFed = end
      gunzip.push(data.subarray(offset, end), end === data.byteLength)
    }
    if (data.byteLength === 0) gunzip.push(new Uint8Array(), true)
    if (!finished) throw new Error(`${label}: truncated gzip stream.`)
    return parser.entries
  } catch (error) {
    throw new Error(`${label}: ${errorMessage(error)}`, { cause: error })
  }
}

function readZip(data: Uint8Array, budget: Budget, label: string): Promise<VirtualEntry[]> {
  return new Promise<VirtualEntry[]>((resolve, reject) => {
    const files: VirtualEntry[] = []
    const names = new Set<string>()
    const active = new Set<UnzipFile>()
    let sourceEntries = 0
    let pending = 0
    let archiveOutput = 0
    let archiveBytesFed = 0
    let allInputFed = false
    let settled = false
    const timeout = setTimeout(() => fail(new Error(`${label}: decompression timed out.`)), 30000)

    const finishIfReady = () => {
      if (settled || !allInputFed || pending !== 0) return
      settled = true
      clearTimeout(timeout)
      resolve(files)
    }
    const fail = (error: unknown) => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      for (const file of active) file.terminate()
      reject(new Error(`${label}: ${errorMessage(error)}`))
    }

    const unzip = new Unzip()
    unzip.register(AsyncUnzipInflate)
    unzip.onfile = (file) => {
      if (settled) return
      active.add(file)
      try {
        countEntry(budget, file.name || label)
        const path = validatedPath(file.name)
        if (/(?:\/|\\)$/.test(file.name)) {
          active.delete(file)
          return
        }
        if (names.has(path)) throw new Error(`${path}: duplicate archive path.`)
        names.add(path)
        if (!isRenderSource(path)) {
          active.delete(file)
          return
        }
        const index = sourceEntries
        sourceEntries += 1
        pending += 1
        const chunks: Uint8Array[] = []
        let fileOutput = 0
        file.ondata = (error, chunk, final) => {
          if (settled) return
          if (error) {
            fail(new Error(`${path}: decompression failed: ${error.message}`))
            return
          }
          fileOutput += chunk.byteLength
          archiveOutput += chunk.byteLength
          if (fileOutput > MAX_FILE_BYTES) {
            fail(new Error(`${path}: individual file size exceeds 1 MiB during decompression.`))
            return
          }
          try {
            addTotalBytes(budget, path, chunk.byteLength)
          } catch (totalError) {
            fail(totalError)
            return
          }
          if (archiveOutput > Math.max(1, archiveBytesFed) * MAX_COMPRESSION_RATIO) {
            fail(new Error(`${path}: compression ratio exceeds ${MAX_COMPRESSION_RATIO}:1 during decompression.`))
            return
          }
          chunks.push(chunk)
          if (!final) return
          files[index] = { path, data: concat(chunks, fileOutput) }
          pending -= 1
          active.delete(file)
          file.terminate()
          finishIfReady()
        }
        file.start()
      } catch (error) {
        fail(error)
      }
    }

    void (async () => {
      try {
        for (let offset = 0; offset < data.byteLength && !settled; offset += CHUNK_BYTES) {
          const end = Math.min(data.byteLength, offset + CHUNK_BYTES)
          archiveBytesFed = end
          unzip.push(data.subarray(offset, end), end === data.byteLength)
          if ((offset / CHUNK_BYTES) % 16 === 0) {
            await new Promise((resolveYield) => setTimeout(resolveYield, 0))
          }
        }
        if (data.byteLength === 0) unzip.push(new Uint8Array(), true)
        allInputFed = true
        finishIfReady()
      } catch (error) {
        fail(error)
      }
    })()
  })
}

function chartName(entries: VirtualEntry[], archivePath: string): { name: string; prefix: string } {
  const candidates = entries.filter((entry) => entry.data && entry.path.split('/').pop() === 'Chart.yaml')
  if (candidates.length === 0) throw new Error(`${archivePath}: packed dependency has no Chart.yaml.`)
  const depth = Math.min(...candidates.map((entry) => entry.path.split('/').length))
  const roots = candidates.filter((entry) => entry.path.split('/').length === depth)
  if (roots.length !== 1) throw new Error(`${archivePath}: packed dependency has ambiguous Chart.yaml files.`)
  const root = roots[0]
  let parsed: unknown
  try {
    parsed = parse(decode(root.data!, root.path), { maxAliasCount: 100 })
  } catch {
    throw new Error(`${root.path}: invalid Chart.yaml.`)
  }
  const name = parsed && typeof parsed === 'object' && 'name' in parsed
    ? (parsed as { name?: unknown }).name
    : undefined
  if (typeof name !== 'string' || !name || name.trim() !== name) {
    throw new Error(`${root.path}: Chart.yaml name must be a non-empty string.`)
  }
  if (validatedPath(name) !== name || name.includes('/') || name.includes('\\')) {
    throw new Error(`${root.path}: Chart.yaml name is not a safe single path segment.`)
  }
  return { name, prefix: root.path.slice(0, root.path.length - 'Chart.yaml'.length) }
}

function expandEntries(entries: VirtualEntry[], budget: Budget, depth: number): RenderInputFile[] {
  const files: RenderInputFile[] = []
  for (const entry of entries) {
    if (!isPackedArchive(entry.path)) {
      if (entry.data) files.push({ path: entry.path, source: decode(entry.data, entry.path) })
      continue
    }
    if (depth >= MAX_PACKED_DEPTH) {
      throw new Error(`${entry.path}: packed dependency nesting limit of ${MAX_PACKED_DEPTH} levels exceeded.`)
    }
    const nested = readTgz(entry.data!, budget, entry.path)
    const chart = chartName(nested, entry.path)
    const parent = entry.path.slice(0, entry.path.lastIndexOf('/'))
    const mapped = nested.map((nestedEntry) => {
      if (depth + 1 >= MAX_PACKED_DEPTH && isPackedArchive(nestedEntry.path)) {
        throw new Error(`${nestedEntry.path}: packed dependency nesting limit of ${MAX_PACKED_DEPTH} levels exceeded.`)
      }
      if (chart.prefix && !nestedEntry.path.startsWith(chart.prefix)) {
        throw new Error(`${nestedEntry.path}: packed dependency entry is outside its chart root.`)
      }
      const relative = nestedEntry.path.slice(chart.prefix.length)
      const path = validatedPath(`${parent}/${chart.name}/${relative}`)
      claimPath(budget, path)
      return { path, data: nestedEntry.data }
    })
    files.push(...expandEntries(mapped, budget, depth + 1))
  }
  return files
}

function expandRoot(entries: VirtualEntry[], budget: Budget): RenderInputFile[] {
  for (const entry of entries) claimPath(budget, entry.path)
  return expandEntries(entries, budget, 0)
}

function newBudget(): Budget {
  return { entries: 0, headers: 0, totalBytes: 0, paths: new Set<string>() }
}

export async function readRenderFolder(input: File[]): Promise<RenderInputFile[]> {
  if (input.length > MAX_ENTRIES) throw new Error(`Folder: entry count exceeds ${MAX_ENTRIES}.`)
  const budget = newBudget()
  const entries: VirtualEntry[] = []
  const names = new Set<string>()
  for (const file of input) {
    countEntry(budget, file.name || 'Folder')
    const path = validatedPath(file.webkitRelativePath || file.name)
    if (names.has(path)) throw new Error(`${path}: duplicate folder path.`)
    names.add(path)
    if (!isRenderSource(path)) {
      entries.push({ path })
      continue
    }
    if (file.size > MAX_FILE_BYTES) throw new Error(`${path}: individual file size exceeds 1 MiB.`)
    const bytes = new Uint8Array(await file.arrayBuffer())
    if (bytes.byteLength !== file.size) throw new Error(`${path}: file changed while being read; retry the import.`)
    if (bytes.byteLength > MAX_FILE_BYTES) throw new Error(`${path}: individual file size exceeds 1 MiB.`)
    addTotalBytes(budget, path, bytes.byteLength)
    entries.push({ path, data: bytes })
  }
  return expandRoot(entries, budget)
}

export async function readRenderArchive(name: string, data: Uint8Array): Promise<RenderInputFile[]> {
  const lower = name.toLowerCase()
  const zip = lower.endsWith('.zip')
  const tgz = lower.endsWith('.tgz') || lower.endsWith('.tar.gz')
  const tar = lower.endsWith('.tar')
  if (!zip && !tgz && !tar) throw new Error(`${name}: expected a .zip, .tgz, .tar.gz, or .tar extension.`)
  if (data.byteLength > MAX_ARCHIVE_BYTES) throw new Error(`${name}: compressed input exceeds 10 MiB.`)
  const budget = newBudget()
  const entries = zip ? await readZip(data, budget, name) : tgz ? readTgz(data, budget, name) : readTar(data, budget, name)
  return expandRoot(entries, budget)
}

export async function readRenderArchiveFile(file: File): Promise<RenderInputFile[]> {
  if (file.size > MAX_ARCHIVE_BYTES) throw new Error(`${file.name}: compressed input exceeds 10 MiB.`)
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (bytes.byteLength !== file.size) throw new Error(`${file.name}: file changed while being read; retry the import.`)
  return readRenderArchive(file.name, bytes)
}
