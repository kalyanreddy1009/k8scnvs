// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { canTypeKey } from './keyPosition'

describe('where YAML keys are suggested', () => {
  it.each([
    ['an empty line', ['spec:'], '  ', true],
    ['a started key', ['spec:'], '  repl', true],
    ['a list item', ['containers:'], '  - na', true],
    ['after a colon', ['spec:'], '  selector:', false],
    ['a value', ['spec:'], '  replicas: t', false],
    ['a comment', ['spec:'], '  # some', false],
    ['a bare dash', ['containers:'], '  -', false],
    ['block text', ['args:', '  - |', '    echo one', ''], '    ec', false],
    ['nested block text', ['data:', '  run.sh: >-', '    if true', '      then'], '      ec', false],
    ['after block text ends', ['data:', '  run.sh: |', '    echo one'], '  ne', true],
    ['a sibling after block text in a list item', ['steps:', '  - script: |', '      echo one'], '    na', true],
    ['block text in a list item', ['steps:', '  - script: |', '      echo one'], '      ec', false],
    ['the top level after block text', ['data:', '  run.sh: |', '    echo one'], 'ki', true],
  ])('%s', (_, linesAbove, prefix, expected) => {
    expect(canTypeKey(linesAbove, prefix)).toBe(expected)
  })
})
