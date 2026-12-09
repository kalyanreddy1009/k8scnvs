// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const MAX_BYTES = 60 * 1024
const REDUCED_MOTION = /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/
const ENTITY = /&(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/y
const TAG = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>/y

// Minimal well-formedness check: balanced tags, quoted attributes, one root, escaped text.
export function xmlProblems(source) {
  const text = source.replace(/^﻿/, '')
  const problems = []
  const stack = []
  let roots = 0
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch === '<') {
      if (text.startsWith('<?', i)) {
        const end = text.indexOf('?>', i)
        if (end < 0) return ['unterminated processing instruction']
        i = end + 2
      } else if (text.startsWith('<!--', i)) {
        const end = text.indexOf('-->', i)
        if (end < 0) return ['unterminated comment']
        i = end + 3
      } else if (text.startsWith('<![CDATA[', i)) {
        const end = text.indexOf(']]>', i)
        if (end < 0) return ['unterminated CDATA']
        i = end + 3
      } else if (text.startsWith('<!', i)) {
        return ['DOCTYPE and other declarations are not allowed']
      } else {
        TAG.lastIndex = i
        const match = TAG.exec(text)
        if (!match) return [`malformed tag near offset ${i}`]
        const [whole, closing, name, , selfClosing] = match
        if (closing) {
          if (stack.pop() !== name) return [`mismatched closing tag </${name}> near offset ${i}`]
        } else {
          if (stack.length === 0) roots += 1
          if (!selfClosing) stack.push(name)
        }
        i += whole.length
      }
    } else if (ch === '&') {
      ENTITY.lastIndex = i
      const match = ENTITY.exec(text)
      if (!match) return [`unescaped ampersand near offset ${i}`]
      i += match[0].length
    } else {
      if (stack.length === 0 && ch.trim() !== '') return [`text outside the root element near offset ${i}`]
      i += 1
    }
  }
  if (stack.length > 0) problems.push(`unclosed tag <${stack.at(-1)}>`)
  if (roots !== 1) problems.push(`expected exactly one root element, found ${roots}`)
  return problems
}

export function checkSvg(name, source, byteLength = Buffer.byteLength(source)) {
  const errors = xmlProblems(source).map((problem) => `${name}: not well-formed XML: ${problem}`)
  const fail = (message) => errors.push(`${name}: ${message}`)
  if (!/<title[\s>]/.test(source)) fail('missing <title>')
  if (!/<desc[\s>]/.test(source)) fail('missing <desc>')
  if (!/viewBox="/.test(source)) fail('missing viewBox')
  if (!REDUCED_MOTION.test(source)) fail('missing prefers-reduced-motion media query')
  if (/<script[\s>/]/i.test(source)) fail('contains <script>')
  if (/<foreignObject[\s>/]/i.test(source)) fail('contains <foreignObject>')
  if (/\b(?:xlink:)?href\s*=\s*["']\s*(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(source)) fail('contains an external href')
  if (/url\(\s*["']?\s*(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(source) || /@import/i.test(source)) fail('references an external resource')
  if (/<image[\s>/]/i.test(source)) fail('embeds an image')
  if (/kubecanvas/i.test(source)) fail('uses the retired product name')
  if (byteLength > MAX_BYTES) fail(`is ${byteLength} bytes, over the ${MAX_BYTES} byte limit`)
  return errors
}

export function checkAssetDirectory(directory) {
  const names = readdirSync(directory).filter((name) => name.endsWith('.svg')).sort()
  const errors = []
  if (names.length === 0) errors.push(`${directory}: no SVG files found`)
  for (const name of names) {
    const path = join(directory, name)
    errors.push(...checkSvg(name, readFileSync(path, 'utf8'), statSync(path).size))
    if (name.endsWith('-dark.svg') && !names.includes(name.replace(/-dark\.svg$/, '-light.svg'))) errors.push(`${name}: missing -light partner`)
  }
  return { count: names.length, errors }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const directory = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'assets')
  const { count, errors } = checkAssetDirectory(directory)
  if (errors.length > 0) {
    for (const error of errors) console.error(error)
    process.exit(1)
  }
  console.log(`check-svg-art: ${count} SVG files OK`)
}
