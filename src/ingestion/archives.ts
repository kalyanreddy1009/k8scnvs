// SPDX-License-Identifier: AGPL-3.0-only
import { AsyncUnzipInflate, Unzip } from 'fflate'
import type { UnzipFile } from 'fflate'
import type { ManifestSource } from '../core'
import { MAX_ARCHIVE_BYTES, MAX_FILE_BYTES, MAX_PROJECT_BYTES, MAX_PROJECT_FILES, formatMiB } from '../core/limits'

const MAX_COMPRESSION_RATIO = 200
const MAX_PATH_DEPTH = 10
const CHUNK_BYTES = 256

function validatedPath(name: string): string {
  if (name.includes('\0')) throw new Error(`${name}: path contains a null byte.`)
  const portable = name.replace(/\\/g, '/')
  if (portable.startsWith('/') || /^[a-zA-Z]:\//.test(portable)) {
    throw new Error(`${name}: absolute paths or drive traversal are not allowed.`)
  }
  const segments = portable.split('/')
  if (segments.some((segment) => segment === '..')) {
    throw new Error(`${name}: path traversal is not allowed.`)
  }
  const meaningful = segments.filter((segment) => segment !== '' && segment !== '.')
  if (meaningful.length > MAX_PATH_DEPTH) {
    throw new Error(`${name}: path nesting exceeds ${MAX_PATH_DEPTH} segments.`)
  }
  return meaningful.join('/')
}

function isYaml(path: string): boolean {
  return /\.ya?ml$/i.test(path)
}

function decode(chunks: Uint8Array[], length: number, path: string): string {
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new Error(`${path}: YAML must be valid UTF-8.`)
  }
}

export async function readZipArchive(data: Uint8Array): Promise<ManifestSource[]> {
  if (data.byteLength > MAX_ARCHIVE_BYTES) throw new Error(`ZIP archive: compressed input exceeds ${formatMiB(MAX_ARCHIVE_BYTES)}.`)
  return new Promise<ManifestSource[]>((resolve, reject) => {
    const files: ManifestSource[] = []
    const names = new Set<string>()
    let activeFile: UnzipFile | undefined
    let entries = 0
    let yamlEntries = 0
    let completedYaml = 0
    let totalOutput = 0
    let archiveBytesFed = 0
    let allInputFed = false
    let settled = false
    const timeout = setTimeout(() => fail(new Error('ZIP archive: decompression timed out.')), 30000)

    const finishIfReady = () => {
      if (settled || !allInputFed || completedYaml !== yamlEntries) return
      settled = true
      clearTimeout(timeout)
      if (files.length === 0) reject(new Error('ZIP archive: no .yaml or .yml files found.'))
      else resolve(files)
    }

    const fail = (error: unknown, path?: string) => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      let failure = error instanceof Error ? error : new Error(String(error))
      if (path && !failure.message.includes(path)) failure = new Error(`${path}: ${failure.message}`)
      activeFile?.terminate()
      reject(failure)
    }

    const unzip = new Unzip()
    unzip.register(AsyncUnzipInflate)
    unzip.onfile = (file) => {
      if (settled) return
      activeFile = file
      entries += 1
      if (entries > MAX_PROJECT_FILES) {
        fail(new Error(`ZIP archive: entry count exceeds ${MAX_PROJECT_FILES}.`))
        return
      }

      let path: string
      try {
        path = validatedPath(file.name)
        if (names.has(path) && isYaml(path)) throw new Error(`${path}: duplicate archive path.`)
        names.add(path)
      } catch (error) {
        fail(error)
        return
      }
      if (!isYaml(path)) return
      yamlEntries += 1

      const chunks: Uint8Array[] = []
      let fileOutput = 0
      file.ondata = (error, chunk, final) => {
        if (settled) return
        if (error) {
          fail(new Error(`${path}: decompression failed: ${error.message}`))
          return
        }
        fileOutput += chunk.byteLength
        totalOutput += chunk.byteLength
        if (fileOutput > MAX_FILE_BYTES) {
          fail(new Error(`${path}: individual file size exceeds ${formatMiB(MAX_FILE_BYTES)} during decompression.`))
          return
        }
        if (totalOutput > MAX_PROJECT_BYTES) {
          fail(new Error(`${path}: total uncompressed size exceeds ${formatMiB(MAX_PROJECT_BYTES)} during decompression.`))
          return
        }
        if (totalOutput > Math.max(1, archiveBytesFed) * MAX_COMPRESSION_RATIO) {
          fail(new Error(`${path}: compression ratio exceeds ${MAX_COMPRESSION_RATIO}:1 during decompression.`))
          return
        }
        chunks.push(chunk)
        if (!final) return
        try {
          files.push({ fileName: path, source: decode(chunks, fileOutput, path) })
          completedYaml += 1
          file.terminate()
          finishIfReady()
        } catch (decodeError) {
          fail(decodeError)
        }
      }
      try {
        file.start()
      } catch (error) {
        fail(error, path)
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
        allInputFed = true
        finishIfReady()
      } catch (error) {
        fail(error)
      }
    })()
  })
}

export async function readFolderFiles(input: File[]): Promise<ManifestSource[]> {
  if (input.length > MAX_PROJECT_FILES) throw new Error(`Folder: entry count exceeds ${MAX_PROJECT_FILES}.`)
  const files: ManifestSource[] = []
  const names = new Set<string>()
  let totalBytes = 0
  for (const file of input) {
    const path = validatedPath(file.webkitRelativePath || file.name)
    if (!isYaml(path)) continue
    if (names.has(path)) throw new Error(`${path}: duplicate folder path.`)
    names.add(path)
    if (file.size > MAX_FILE_BYTES) throw new Error(`${path}: individual file size exceeds ${formatMiB(MAX_FILE_BYTES)}.`)
    totalBytes += file.size
    if (totalBytes > MAX_PROJECT_BYTES) throw new Error(`${path}: total input size exceeds ${formatMiB(MAX_PROJECT_BYTES)}.`)
    const bytes = new Uint8Array(await file.arrayBuffer())
    if (bytes.byteLength !== file.size) throw new Error(`${path}: file changed while being read; retry the import.`)
    files.push({ fileName: path, source: decode([bytes], bytes.byteLength, path) })
  }
  if (files.length === 0) throw new Error('Folder: no .yaml or .yml files found.')
  return files
}
