// SPDX-License-Identifier: AGPL-3.0-only
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import { readFolderFiles, readZipArchive } from './archives'

const deployment = 'apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: web\n'
const service = 'apiVersion: v1\nkind: Service\nmetadata:\n  name: web\n'

/** Runs of one letter: zipped about 25 times smaller, below the ratio that counts as a zip bomb. */
function runsOfLetters(length: number): Uint8Array {
  const letters = randomBytes(Math.ceil(length / 40))
  return new Uint8Array(length).map((_, index) => 97 + (letters[Math.floor(index / 40)]! % 16))
}

describe('safe ZIP ingestion', () => {
  it('imports valid YAML with exact source and relative paths', async () => {
    const archive = zipSync({
      'workloads/deployment.yaml': strToU8(deployment),
      'network/service.yml': strToU8(service),
      'README.md': strToU8('ignored'),
    })

    await expect(readZipArchive(archive)).resolves.toEqual([
      { fileName: 'workloads/deployment.yaml', source: deployment },
      { fileName: 'network/service.yml', source: service },
    ])
  })

  it.each([
    '../outside.yaml',
    '/absolute.yaml',
    'C:\\outside.yaml',
    'safe/../../outside.yaml',
    'a/b/c/d/e/f/g/h/i/j/k.yaml',
  ])('rejects unsafe or excessive path %s', async (path) => {
    const archive = zipSync({ [path]: strToU8(service) })
    await expect(readZipArchive(archive)).rejects.toThrow(/traversal|absolute|nesting/i)
  })

  it('rejects excessive entry counts', async () => {
    const entries = Object.fromEntries(Array.from({ length: 501 }, (_, index) => [`${index}.yaml`, strToU8('')]))
    await expect(readZipArchive(zipSync(entries))).rejects.toThrow(/entry count/i)
  })

  it('rejects an actual streamed zip bomb by compression ratio', async () => {
    const archive = zipSync({ 'bomb.yaml': new Uint8Array(512 * 1024) })
    expect(archive.byteLength).toBeLessThan(10 * 1024)
    await expect(readZipArchive(archive)).rejects.toThrow(/compression ratio/i)
  })

  it('uses bounded asynchronous inflation and rejects a 32 MiB bomb', async () => {
    const implementation = await readFile('src/ingestion/archives.ts', 'utf8')
    expect(implementation).toContain('register(AsyncUnzipInflate)')
    expect(implementation).not.toContain('register(UnzipInflate)')
    expect(implementation).toMatch(/CHUNK_BYTES = 256/)
    const archive = zipSync({ 'bomb.yaml': new Uint8Array(32 * 1024 * 1024) })
    await expect(readZipArchive(archive)).rejects.toThrow(/compression ratio|individual file size/i)
  }, 20000)

  it('rejects actual output over the individual size limit', async () => {
    const archive = zipSync({ 'large.yaml': randomBytes(4 * 1024 * 1024 + 1) })
    await expect(readZipArchive(archive)).rejects.toThrow(/individual.*size|4 MiB/i)
  })

  it('rejects actual aggregate output over the total size limit', async () => {
    const file = runsOfLetters(900 * 1024)
    const entries = Object.fromEntries(Array.from({ length: 19 }, (_, index) => [
      `${index}.yaml`, file,
    ]))
    await expect(readZipArchive(zipSync(entries))).rejects.toThrow(/total uncompressed size exceeds 16 MiB/)
  }, 20000)
})

describe('folder ingestion', () => {
  it('continues to ignore non-YAML documentation', async () => {
    const yaml = new File([deployment], 'deployment.yaml')
    const readme = new File(['# ignored'], 'README.md')
    await expect(readFolderFiles([yaml, readme])).resolves.toEqual([
      { fileName: 'deployment.yaml', source: deployment },
    ])
  })

  it('preserves folder-relative YAML sources', async () => {
    const first = new File([deployment], 'deployment.yaml')
    Object.defineProperty(first, 'webkitRelativePath', { value: 'project/workloads/deployment.yaml' })
    const second = new File([service], 'service.yaml')
    Object.defineProperty(second, 'webkitRelativePath', { value: 'project/network/service.yaml' })

    await expect(readFolderFiles([first, second])).resolves.toEqual([
      { fileName: 'project/workloads/deployment.yaml', source: deployment },
      { fileName: 'project/network/service.yaml', source: service },
    ])
  })
})
