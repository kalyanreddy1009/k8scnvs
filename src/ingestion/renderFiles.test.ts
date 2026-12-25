// SPDX-License-Identifier: AGPL-3.0-only
import { randomBytes } from 'node:crypto'
import { gzipSync, strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { readRenderArchive, readRenderArchiveFile, readRenderFolder } from './renderFiles'

const chart = 'apiVersion: v2\nname: root-chart\nversion: 1.0.0\n'
const values = 'replicaCount: 2\nimage:\n  tag: latest\n'
const helpers = '{{- define "root-chart.name" -}}{{ .Chart.Name }}{{- end -}}\n'

type TarEntry = {
  name: string
  data?: Uint8Array | string
  type?: '0' | '1' | '2' | '3' | '5' | 'g'
  prefix?: string
  paxPath?: string
  longName?: string
  linkName?: string
}

function concat(chunks: Uint8Array[]): Uint8Array {
  const result = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.byteLength, 0))
  let offset = 0
  for (const chunk of chunks) {
    result.set(chunk, offset)
    offset += chunk.byteLength
  }
  return result
}

function textField(header: Uint8Array, offset: number, length: number, value: string): void {
  const bytes = strToU8(value)
  if (bytes.byteLength > length) throw new Error(`Test tar field is too long: ${value}`)
  header.set(bytes, offset)
}

function octalField(header: Uint8Array, offset: number, length: number, value: number): void {
  textField(header, offset, length, `${value.toString(8).padStart(length - 1, '0')}\0`)
}

function tarHeader(name: string, size: number, type = '0', prefix = '', linkName = ''): Uint8Array {
  const header = new Uint8Array(512)
  textField(header, 0, 100, name)
  octalField(header, 100, 8, 0o644)
  octalField(header, 108, 8, 0)
  octalField(header, 116, 8, 0)
  octalField(header, 124, 12, size)
  octalField(header, 136, 12, 0)
  header.fill(32, 148, 156)
  textField(header, 156, 1, type)
  textField(header, 157, 100, linkName)
  textField(header, 257, 6, 'ustar\0')
  textField(header, 263, 2, '00')
  textField(header, 345, 155, prefix)
  let checksum = 0
  for (const byte of header) checksum += byte
  textField(header, 148, 8, `${checksum.toString(8).padStart(6, '0')}\0 `)
  return header
}

function padded(data: Uint8Array): Uint8Array[] {
  const padding = new Uint8Array((512 - (data.byteLength % 512)) % 512)
  return [data, padding]
}

function paxRecord(key: string, value: string): Uint8Array {
  const suffix = strToU8(` ${key}=${value}\n`)
  let length = suffix.byteLength + 1
  while (strToU8(String(length)).byteLength + suffix.byteLength !== length) {
    length = strToU8(String(length)).byteLength + suffix.byteLength
  }
  return concat([strToU8(String(length)), suffix])
}

function tar(entries: TarEntry[]): Uint8Array {
  const chunks: Uint8Array[] = []
  for (const entry of entries) {
    const data = typeof entry.data === 'string' ? strToU8(entry.data) : entry.data ?? new Uint8Array()
    if (entry.paxPath) {
      const pax = paxRecord('path', entry.paxPath)
      chunks.push(tarHeader('PaxHeaders/path', pax.byteLength, 'x'))
      chunks.push(...padded(pax))
    }
    if (entry.longName) {
      const longName = concat([strToU8(entry.longName), new Uint8Array(1)])
      chunks.push(tarHeader('./@LongLink', longName.byteLength, 'L'))
      chunks.push(...padded(longName))
    }
    chunks.push(tarHeader(entry.name, data.byteLength, entry.type, entry.prefix, entry.linkName))
    if (entry.type !== '5') chunks.push(...padded(data))
  }
  chunks.push(new Uint8Array(1024))
  return concat(chunks)
}

function folderFile(path: string, source: string | Uint8Array): File {
  const file = new File([source as BlobPart], path.split('/').pop() ?? path)
  Object.defineProperty(file, 'webkitRelativePath', { value: path })
  return file
}

function packedChart(name: string, extra: TarEntry[] = []): Uint8Array {
  return gzipSync(tar([
    { name: `${name}/Chart.yaml`, data: `apiVersion: v2\nname: ${name}\nversion: 1.0.0\n` },
    { name: `${name}/values.yaml`, data: 'enabled: true\n' },
    { name: `${name}/templates/config.yaml`, data: 'apiVersion: v1\nkind: ConfigMap\n' },
    ...extra,
  ]))
}

function repeatedBytes(length: number): Uint8Array {
  const unit = randomBytes(64 * 1024).map((byte) => 32 + (byte % 95))
  const data = new Uint8Array(length)
  for (let offset = 0; offset < data.byteLength; offset += unit.byteLength) {
    data.set(unit.subarray(0, Math.min(unit.byteLength, data.byteLength - offset)), offset)
  }
  return data
}

function repeatedText(fileCount: number, fileBytes: number): Record<string, Uint8Array> {
  const data = repeatedBytes(fileBytes)
  return Object.fromEntries(Array.from({ length: fileCount }, (_, index) => [`${index}.yaml`, data]))
}

describe('render folder ingestion', () => {
  it('keeps complete chart and Kustomize text with normalized relative paths', async () => {
    const files = [
      folderFile('project/Chart.yaml', chart),
      folderFile('project/values.yaml', values),
      folderFile('project/Chart.lock', 'dependencies: []\n'),
      folderFile('project/.helmignore', '.git\n'),
      folderFile('project/templates/_helpers.tpl', helpers),
      folderFile('project/templates/settings.conf', 'enabled=true\n'),
      folderFile('project/templates/arbitrary.svg', '<svg>text</svg>\n'),
      folderFile('project/kustomization', 'resources:\n  - templates/config.yaml\n'),
      folderFile('project/patch.json', '{"apiVersion":"v1"}\n'),
      folderFile('project/credentials.env', 'TOKEN=redacted-at-render\n'),
      folderFile('project/extensionless-settings', 'enabled=true\n'),
      folderFile('project/README.md', '# Render notes\n'),
      folderFile('project/logo.png', new Uint8Array([0, 255, 1, 2])),
    ]

    const result = await readRenderFolder(files)
    expect(result.map((file) => file.path)).toEqual([
      'project/Chart.yaml',
      'project/values.yaml',
      'project/Chart.lock',
      'project/.helmignore',
      'project/templates/_helpers.tpl',
      'project/templates/settings.conf',
      'project/templates/arbitrary.svg',
      'project/kustomization',
      'project/patch.json',
      'project/credentials.env',
      'project/extensionless-settings',
      'project/README.md',
    ])
    expect(result[4]).toEqual({ path: 'project/templates/_helpers.tpl', source: helpers })
  })

  it('rejects duplicate normalized paths and invalid UTF-8 source', async () => {
    await expect(readRenderFolder([
      folderFile('project/values.yaml', values),
      folderFile('project/./values.yaml', values),
    ])).rejects.toThrow(/duplicate/i)
    await expect(readRenderFolder([
      folderFile('project/templates/bad.txt', new Uint8Array([0xc3, 0x28])),
    ])).rejects.toThrow(/UTF-8/i)
  })
})

describe('render archive ingestion', () => {
  it('rejects an oversized File before reading its ArrayBuffer', async () => {
    const file = new File(['small'], 'oversize.tgz')
    Object.defineProperty(file, 'size', { value: 10 * 1024 * 1024 + 1 })
    let reads = 0
    file.arrayBuffer = async () => {
      reads += 1
      return new ArrayBuffer(1)
    }
    await expect(readRenderArchiveFile(file)).rejects.toThrow(/compressed input exceeds 10 MiB/)
    expect(reads).toBe(0)
  })

  it('reads an official-style root tgz with ustar prefix, PAX path, and GNU longname', async () => {
    const longRoot = `root-${'segment'.repeat(16)}`
    const archive = gzipSync(tar([
      { name: 'Chart.yaml', prefix: 'root-chart', data: chart },
      { name: 'values.yaml', prefix: 'root-chart', data: values },
      { name: 'ignored', paxPath: 'root-chart/templates/from-pax.txt', data: 'pax text\n' },
      { name: 'ignored', longName: `${longRoot}/templates/from-longname.txt`, data: 'long text\n' },
    ]))

    await expect(readRenderArchive('root-chart.tgz', archive)).resolves.toEqual([
      { path: 'root-chart/Chart.yaml', source: chart },
      { path: 'root-chart/values.yaml', source: values },
      { path: 'root-chart/templates/from-pax.txt', source: 'pax text\n' },
      { path: `${longRoot}/templates/from-longname.txt`, source: 'long text\n' },
    ])
  })

  it('reads template and helper text from zip without dropping markdown', async () => {
    const archive = zipSync({
      'chart/templates/_helpers.tpl': strToU8(helpers),
      'chart/templates/notes.txt': strToU8('plain text\n'),
      'chart/README.md': strToU8('# chart\n'),
      'chart/logo.png': new Uint8Array([0, 255]),
    })
    await expect(readRenderArchive('chart.zip', archive)).resolves.toEqual([
      { path: 'chart/templates/_helpers.tpl', source: helpers },
      { path: 'chart/templates/notes.txt', source: 'plain text\n' },
      { path: 'chart/README.md', source: '# chart\n' },
    ])
  })

  it('unpacks a vendored dependency using its Chart.yaml name', async () => {
    const archive = gzipSync(tar([
      { name: 'root-chart/Chart.yaml', data: chart },
      { name: 'root-chart/charts/dependency.tgz', data: packedChart('dependency') },
    ]))
    const result = await readRenderArchive('root-chart.tgz', archive)
    expect(result).toEqual([
      { path: 'root-chart/Chart.yaml', source: chart },
      { path: 'root-chart/charts/dependency/Chart.yaml', source: 'apiVersion: v2\nname: dependency\nversion: 1.0.0\n' },
      { path: 'root-chart/charts/dependency/values.yaml', source: 'enabled: true\n' },
      { path: 'root-chart/charts/dependency/templates/config.yaml', source: 'apiVersion: v1\nkind: ConfigMap\n' },
    ])
    expect(result.some((file) => file.path.endsWith('.tgz'))).toBe(false)
  })

  it('recursively unpacks dependencies from a root tgz', async () => {
    const second = packedChart('second')
    const first = packedChart('first', [{ name: 'first/charts/second.tgz', data: second }])
    const archive = gzipSync(tar([
      { name: 'root/Chart.yaml', data: chart },
      { name: 'root/charts/first.tgz', data: first },
    ]))
    const result = await readRenderArchive('root.tgz', archive)
    expect(result.some((file) => file.path === 'root/charts/first/charts/second/templates/config.yaml')).toBe(true)
  })

  it('rejects unsupported extensions and compressed input over 10 MiB', async () => {
    await expect(readRenderArchive('chart.rar', new Uint8Array())).rejects.toThrow(/extension/i)
    await expect(readRenderArchive('chart.zip', new Uint8Array(10 * 1024 * 1024 + 1))).rejects.toThrow(/10 MiB/i)
  })

  it.each([
    '../outside.yaml',
    '/absolute.yaml',
    'C:/outside.yaml',
    'C:outside.yaml',
    '\\\\server\\share\\outside.yaml',
    'safe/../../outside.yaml',
    'safe\\..\\outside.yaml',
    'a/b/c/d/e/f/g/h/i/j/k.yaml',
  ])('rejects unsafe archive path %s', async (path) => {
    await expect(readRenderArchive('chart.zip', zipSync({ [path]: strToU8(values) }))).rejects.toThrow(/traversal|absolute|drive|UNC|nesting/i)
  })

  it('rejects null bytes in PAX paths', async () => {
    const archive = tar([{ name: 'safe', paxPath: 'safe\0.yaml', data: values }])
    await expect(readRenderArchive('chart.tar', archive)).rejects.toThrow(/null/i)
  })

  it.each(['1', '2'] as const)('rejects tar link entry type %s', async (type) => {
    const archive = tar([{ name: 'root/Chart.yaml', data: chart }, { name: 'root/link', type, linkName: 'target' }])
    await expect(readRenderArchive('chart.tar', archive)).rejects.toThrow(/link/i)
  })

  it('rejects special tar entries', async () => {
    const archive = tar([{ name: 'root/device', type: '3' }])
    await expect(readRenderArchive('chart.tar', archive)).rejects.toThrow(/special/i)
  })

  it('rejects invalid UTF-8 and duplicate normalized archive paths', async () => {
    await expect(readRenderArchive('chart.zip', zipSync({
      'chart/templates/bad.txt': new Uint8Array([0xc3, 0x28]),
    }))).rejects.toThrow(/UTF-8/i)
    await expect(readRenderArchive('chart.zip', zipSync({
      'chart/values.yaml': strToU8(values),
      'chart/./values.yaml': strToU8(values),
    }))).rejects.toThrow(/duplicate/i)
  })

  it('enforces logical entry count and actual individual file size', async () => {
    const tooMany = Object.fromEntries(Array.from({ length: 201 }, (_, index) => [`${index}.yaml`, strToU8('')]))
    await expect(readRenderArchive('chart.zip', zipSync(tooMany))).rejects.toThrow(/entry count/i)
    await expect(readRenderArchive('chart.zip', zipSync({
      'large.yaml': randomBytes(1024 * 1024 + 1),
    }))).rejects.toThrow(/individual.*size|1 MiB/i)
  })

  it('enforces actual aggregate source size', async () => {
    await expect(readRenderArchive('chart.zip', zipSync(repeatedText(10, 900 * 1024)))).rejects.toThrow(/total.*size|8 MiB/i)
  }, 20000)

  it('rejects streamed zip and gzip bombs by compression ratio', async () => {
    await expect(readRenderArchive('bomb.zip', zipSync({
      'bomb.yaml': new Uint8Array(512 * 1024),
    }))).rejects.toThrow(/compression ratio/i)
    await expect(readRenderArchive('bomb.tgz', gzipSync(tar([
      { name: 'root/bomb.yaml', data: new Uint8Array(512 * 1024) },
    ])))).rejects.toThrow(/compression ratio/i)
  })

  it('caps the actual inflated tar stream independently of source and ratio budgets', async () => {
    const unit = randomBytes(16 * 1024)
    const payload = new Uint8Array(960 * 1024)
    for (let offset = 0; offset < payload.byteLength; offset += unit.byteLength) {
      payload.set(unit.subarray(0, Math.min(unit.byteLength, payload.byteLength - offset)), offset)
    }
    const metadata = Array.from({ length: 18 }, (_, index): TarEntry => ({
      name: `PaxHeaders/global-${index}`, type: 'g', data: payload,
    }))
    const archive = gzipSync(tar(metadata))
    expect(archive.byteLength).toBeLessThan(10 * 1024 * 1024)
    expect(archive.byteLength * 200).toBeGreaterThan(18 * payload.byteLength)

    await expect(readRenderArchive('metadata.tgz', archive)).rejects.toThrow(
      /^metadata\.tgz: inflated tar stream exceeds 16 MiB\.$/,
    )
  }, 20000)

  it('does not echo packed Chart.yaml source or YAML parser excerpts in errors', async () => {
    const canary = 'RENDER-SECRET-SOURCE-CANARY-9f27c1'
    const invalid = gzipSync(tar([
      { name: 'dependency/Chart.yaml', data: `name: [${canary}\n` },
    ]))
    const error: unknown = await readRenderArchive('root.tar', tar([
      { name: 'root/Chart.yaml', data: chart },
      { name: 'root/charts/dependency.tgz', data: invalid },
    ])).then(() => undefined, (reason: unknown) => reason)

    expect(error).toBeInstanceOf(Error)
    const message = (error as Error).message
    expect(message).not.toContain(canary)
    expect(message).toBe('dependency/Chart.yaml: invalid Chart.yaml.')
    expect((error as Error).cause).toBeUndefined()
  })

  it('enforces count, size, and ratio limits while expanding a packed chart', async () => {
    const manyEntries = Array.from({ length: 200 }, (_, index): TarEntry => ({
      name: `dependency/${index}.yaml`, data: 'value: true\n',
    }))
    const tooMany = gzipSync(tar([
      { name: 'dependency/Chart.yaml', data: 'name: dependency\n' },
      ...manyEntries,
    ]))
    await expect(readRenderArchive('root.tar', tar([
      { name: 'root/Chart.yaml', data: chart },
      { name: 'root/charts/dependency.tgz', data: tooMany },
    ]))).rejects.toThrow(/entry count/i)

    const large = gzipSync(tar([
      { name: 'dependency/Chart.yaml', data: 'name: dependency\n' },
      { name: 'dependency/large.yaml', data: repeatedBytes(1024 * 1024 + 1) },
    ]))
    await expect(readRenderArchive('root.tar', tar([
      { name: 'root/Chart.yaml', data: chart },
      { name: 'root/charts/dependency.tgz', data: large },
    ]))).rejects.toThrow(/dependency\/large\.yaml: individual file size/i)

    const bomb = gzipSync(tar([
      { name: 'dependency/Chart.yaml', data: 'name: dependency\n' },
      { name: 'dependency/bomb.yaml', data: new Uint8Array(512 * 1024) },
    ]))
    await expect(readRenderArchive('root.tar', tar([
      { name: 'root/Chart.yaml', data: chart },
      { name: 'root/charts/dependency.tgz', data: bomb },
    ]))).rejects.toThrow(/compression ratio|1 MiB|individual.*size/i)
  })

  it('rejects packed dependency collisions and archives outside charts directories', async () => {
    await expect(readRenderArchive('root.tar', tar([
      { name: 'root/Chart.yaml', data: chart },
      { name: 'root/charts/dependency/values.yaml', data: 'existing: true\n' },
      { name: 'root/charts/packed.tgz', data: packedChart('dependency') },
    ]))).rejects.toThrow(/collision|duplicate/i)
    await expect(readRenderArchive('root.tar', tar([
      { name: 'root/Chart.yaml', data: chart },
      { name: 'root/disguised/dependency.tgz', data: packedChart('dependency') },
    ]))).rejects.toThrow(/outside charts/i)
  })

  it('rejects dependency nesting beyond four packed levels', async () => {
    const manifest = (name: string, extra: TarEntry[] = []) => gzipSync(tar([
      { name: `${name}/Chart.yaml`, data: `name: ${name}\n` },
      ...extra,
    ]))
    let packed = manifest('level4')
    for (let level = 3; level >= 0; level -= 1) {
      packed = manifest(`level${level}`, [{
        name: `level${level}/charts/level${level + 1}.tgz`, data: packed,
      }])
    }
    await expect(readRenderArchive('root.tar', tar([
      { name: 'root/Chart.yaml', data: chart },
      { name: 'root/charts/level0.tgz', data: packed },
    ]))).rejects.toThrow(/nesting limit/i)
  })
})
