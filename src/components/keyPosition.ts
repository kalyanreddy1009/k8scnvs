// SPDX-License-Identifier: AGPL-3.0-only

const KEY_PREFIX = /^\s*(?:-\s+)*(?:[A-Za-z][\w./-]*)?$/
const BLOCK_TEXT_HEADER = /(?:^|[\s:-])[|>][+\-\d]{0,2}\s*(?:#.*)?$/

/** Column of the key on this line, which for a list item comes after its dashes. */
function keyColumn(line: string): number {
  return /^\s*(?:-\s+(?=[^\s|>]))*/.exec(line)![0].length
}

function indentOf(line: string): number {
  return line.length - line.trimStart().length
}

/**
 * Whether a YAML key can be typed after `prefix`, the text before the cursor on its line.
 * Keys offered anywhere else (after a colon, in a comment or in block text) could be inserted by
 * pressing Enter for a new line.
 */
export function canTypeKey(linesAbove: string[], prefix: string): boolean {
  if (!KEY_PREFIX.test(prefix)) return false
  let indent = indentOf(prefix)
  for (let index = linesAbove.length - 1; index >= 0 && indent > 0; index -= 1) {
    const line = linesAbove[index]!
    if (line.trim() === '' || indentOf(line) >= indent) continue
    if (BLOCK_TEXT_HEADER.test(line) && indent > keyColumn(line)) return false
    indent = indentOf(line)
  }
  return true
}
