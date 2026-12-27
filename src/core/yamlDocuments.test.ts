// SPDX-License-Identifier: AGPL-3.0-only
import { parseAllDocuments } from 'yaml'
import { describe, expect, it } from 'vitest'
import { markDuplicateKeys, parseYamlDocuments } from './yamlDocuments'

function firstError(source: string) {
  const [document] = parseYamlDocuments(source, { prettyErrors: false })
  return document.errors[0]
}

function libraryError(source: string) {
  const [document] = parseAllDocuments(source, { prettyErrors: false })
  return document.errors[0]
}

describe('duplicate key detection', () => {
  it.each([
    ['a block map', 'a: 1\nb: 2\na: 3\n'],
    ['a flow map', '{ a: 1, b: 2, a: 3 }\n'],
    ['a nested map', 'metadata:\n  labels:\n    app: web\n    app: api\n'],
  ])('reports the same error as the library for %s', (_label, source) => {
    const expected = libraryError(source)
    const actual = firstError(source)
    expect(expected).toBeDefined()
    expect(actual.code).toBe(expected.code)
    expect(actual.message).toBe(expected.message)
    expect(actual.pos[0]).toBe(expected.pos[0])
  })

  it('does not report keys that only look alike across different maps', () => {
    const [document] = parseYamlDocuments('a:\n  name: one\nb:\n  name: two\n', { prettyErrors: false })
    expect(document.errors).toHaveLength(0)
  })

  it('keeps errors sorted by position', () => {
    const [document] = parseYamlDocuments('x: 1\nx: 2\ny: 1\ny: 2\n', { prettyErrors: false })
    const positions = document.errors.map((error) => error.pos[0])
    expect(positions).toEqual([...positions].sort((left, right) => left - right))
    expect(positions).toHaveLength(2)
  })

  it('marks duplicates on a document parsed without uniqueKeys', () => {
    const [document] = parseAllDocuments('a: 1\na: 2\n', { prettyErrors: false, uniqueKeys: false })
    expect(document.errors).toHaveLength(0)
    markDuplicateKeys(document)
    expect(document.errors.map((error) => error.code)).toEqual(['DUPLICATE_KEY'])
  })
})
