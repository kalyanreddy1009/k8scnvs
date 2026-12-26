// SPDX-License-Identifier: AGPL-3.0-only
// Release-readiness checks for documentation, licensing and naming. Uses node builtins only.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, normalize, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const SPDX_LINE = 'SPDX-License-Identifier: AGPL-3.0-only'
const SPDX_HEADER_LINES = 3
const REQUIRED_FILES = ['LICENSE', 'NOTICE', 'COMMERCIAL-LICENSE.md', 'CLA.md', 'CONTRIBUTING.md', 'CHANGELOG.md', 'docs/THIRD_PARTY_NOTICES.md']
const LEGACY_NAME = /kubecanvas/i
const LEGACY_NAME_ALLOWED = [/^src\/persistence\/legacyMigration(\.test)?\.ts$/, /^src\/welcome\/firstVisit(\.test)?\.ts$/, /^CHANGELOG\.md$/, /^scripts\/check-docs(\.test)?\.mjs$/, /^scripts\/check-svg-art(\.test)?\.mjs$/]
const BINARY_FILE = /\.(png|jpe?g|gif|webp|avif|mp4|bin|ico|woff2?|zip|tgz|gz)$/i
const SOURCE_FILE = /^(src|scripts|helper|e2e[^/]*)\/.*\.(ts|tsx|mjs|js|go)$/
const SOURCE_EXEMPT = [/^src\/schema\/compiled\//, /\/fixtures\//, /\/testdata\//, /\.d\.ts$/]
const MARKDOWN_LINK = /\]\(([^)\s#]+)(?:#[^)]*)?\)|(?:src|srcset|href)="([^"#]+)"/g
const LINKED_DOCS = ['README.md', 'docs/TUTORIAL.md', 'docs/USER_GUIDE.md', 'docs/TROUBLESHOOTING.md', 'docs/ARCHITECTURE.md', 'docs/DESIGN.md', 'docs/RELEASING.md', 'docs/FEATURES.md', 'docs/PERFORMANCE.md', 'docs/ROADMAP.md', 'CONTRIBUTING.md', 'COMMERCIAL-LICENSE.md']

export function trackedFiles(cwd = process.cwd()) {
  return execFileSync('git', ['ls-files', '-z'], { cwd, encoding: 'utf8' }).split('\0').filter(Boolean)
}

export function needsSpdx(file) {
  return SOURCE_FILE.test(file) && !SOURCE_EXEMPT.some((pattern) => pattern.test(file))
}

export function missingSpdx(files, read) {
  return files
    .filter(needsSpdx)
    .filter((file) => !read(file).split(/\r?\n/, SPDX_HEADER_LINES).some((line) => line.includes(SPDX_LINE)))
}

export function legacyNameHits(files, read) {
  return files
    .filter((file) => !LEGACY_NAME_ALLOWED.some((pattern) => pattern.test(file)) && !BINARY_FILE.test(file))
    .filter((file) => LEGACY_NAME.test(read(file)))
}

export function brokenLinks(docPath, content, exists) {
  const broken = []
  for (const match of content.matchAll(MARKDOWN_LINK)) {
    const target = match[1] ?? match[2]
    if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target)) continue
    const resolved = normalize(join(dirname(docPath), decodeURIComponent(target)))
    if (!exists(resolved)) broken.push(`${docPath} -> ${target}`)
  }
  return broken
}

function main() {
  const read = (file) => readFileSync(file, 'utf8')
  const files = trackedFiles()
  const problems = []
  for (const file of REQUIRED_FILES) if (!existsSync(file)) problems.push(`missing required file: ${file}`)
  const pkg = JSON.parse(read('package.json'))
  if (pkg.license !== 'AGPL-3.0-only') problems.push(`package.json license is "${pkg.license}", expected AGPL-3.0-only`)
  if (existsSync('NOTICE') && !read('NOTICE').includes('AGPL-3.0-only')) problems.push('NOTICE does not state AGPL-3.0-only')
  if (existsSync('LICENSE') && !read('LICENSE').includes('GNU AFFERO GENERAL PUBLIC LICENSE')) problems.push('LICENSE is not the AGPL text')
  for (const file of missingSpdx(files, read)) problems.push(`missing SPDX header: ${file}`)
  for (const file of legacyNameHits(files, read)) problems.push(`legacy product name in: ${file}`)
  for (const doc of LINKED_DOCS.filter((name) => existsSync(name))) {
    for (const link of brokenLinks(doc, read(doc), existsSync)) problems.push(`broken link: ${link}`)
  }
  if (problems.length > 0) {
    console.error(`Documentation checks failed (${problems.length}):\n- ${problems.join('\n- ')}`)
    process.exitCode = 1
    return
  }
  console.log(`Documentation checks passed: ${files.length} tracked files, ${LINKED_DOCS.length} linked documents.`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
