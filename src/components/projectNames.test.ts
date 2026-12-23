// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vitest'
import { availableName } from './projectNames'

it.each([
  ['Shop', [], 'Shop'],
  [' Shop ', ['Other'], 'Shop'],
  ['Shop', ['shop'], 'Shop 2'],
  ['Shop', ['Shop', 'Shop 2', 'Shop 4'], 'Shop 3'],
])('names %j next to %j as %j', (requested, taken, expected) => {
  expect(availableName(requested, taken)).toBe(expected)
})
