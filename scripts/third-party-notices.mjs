// SPDX-License-Identifier: AGPL-3.0-only
// Generates docs/THIRD_PARTY_NOTICES.md from the production npm tree and the Go module inventory.
// Usage: node scripts/third-party-notices.mjs            (write the file)
//        node scripts/third-party-notices.mjs --check    (exit 1 if the committed file is stale)

import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const rootDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outputPath = join(rootDirectory, 'docs', 'THIRD_PARTY_NOTICES.md')
const goInventoryScript = join(rootDirectory, 'scripts', 'go-dependencies.mjs')
const nodeModulesSegment = 'node_modules/'

export const AGPL_COMPATIBLE_LICENCES = [
  'MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', '0BSD', 'Apache-2.0', 'MPL-2.0', 'Unlicense',
  'CC0-1.0', 'Python-2.0', 'BlueOak-1.0.0', 'Zlib', 'CC-BY-4.0', 'LGPL-2.1-or-later',
  'LGPL-3.0-or-later', 'GPL-3.0-or-later', 'AGPL-3.0-only', 'AGPL-3.0-or-later',
  // Fonts: OFL-1.1 explicitly allows bundling and redistributing fonts with any software, including AGPL software.
  'OFL-1.1',
]

const unknownLicence = 'UNKNOWN'

export function normaliseLicence(value) {
  if (typeof value === 'string' && value.trim()) return value.trim()
  if (Array.isArray(value)) {
    const parts = value.map(normaliseLicence).filter((part) => part !== unknownLicence)
    return parts.length ? parts.join(' OR ') : unknownLicence
  }
  if (value && typeof value === 'object' && typeof value.type === 'string' && value.type.trim()) {
    return value.type.trim()
  }
  return unknownLicence
}

export function isAllowed(licence) {
  const expression = licence.replace(/[()]/g, '').trim()
  if (!expression || expression === unknownLicence) return false
  if (/\sOR\s/.test(expression)) return expression.split(/\s+OR\s+/).some(isAllowed)
  if (/\sAND\s/.test(expression)) return expression.split(/\s+AND\s+/).every(isAllowed)
  return AGPL_COMPATIBLE_LICENCES.includes(expression)
}

export function flaggedPackages(packages) {
  return packages.filter((entry) => !isAllowed(entry.licence))
}

export function groupByLicence(packages) {
  const groups = new Map()
  for (const entry of packages) {
    groups.set(entry.licence, [...(groups.get(entry.licence) ?? []), entry])
  }
  return [...groups.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([licence, members]) => ({
      licence,
      packages: [...members].sort((left, right) => left.name.localeCompare(right.name)),
    }))
}

export function repositoryUrl(repository) {
  const raw = typeof repository === 'string' ? repository : repository?.url ?? ''
  const trimmed = raw.trim()
  if (!trimmed) return '-'
  if (trimmed.startsWith('github:')) return `https://github.com/${trimmed.slice('github:'.length)}`
  return trimmed.replace(/^git\+/, '').replace(/\.git$/, '')
}

function packageNameFromKey(key) {
  return key.slice(key.lastIndexOf(nodeModulesSegment) + nodeModulesSegment.length)
}

function resolvePackageKey(packages, fromKey, name) {
  let base = fromKey
  for (;;) {
    const candidate = base ? `${base}/${nodeModulesSegment}${name}` : `${nodeModulesSegment}${name}`
    if (packages[candidate]) return candidate
    if (!base) return undefined
    const index = base.lastIndexOf(`/${nodeModulesSegment}`)
    base = index >= 0 ? base.slice(0, index) : ''
  }
}

// Walks production dependencies (lock entries without "dev": true) from the root package.
export function collectNpmPackages(lock, readManifest) {
  const packages = lock.packages ?? {}
  const rootEntry = packages[''] ?? {}
  const queue = Object.keys(rootEntry.dependencies ?? {}).map((name) => ({ name, from: '' }))
  const visited = new Map()
  while (queue.length > 0) {
    const { name, from } = queue.shift()
    const key = resolvePackageKey(packages, from, name)
    if (!key) throw new Error(`Cannot resolve ${name} (required by ${from || 'root'}) in package-lock.json`)
    if (visited.has(key) || packages[key].dev === true) continue
    const manifest = readManifest(key)
    visited.set(key, {
      ecosystem: 'npm',
      name: packageNameFromKey(key),
      version: packages[key].version ?? manifest.version ?? '-',
      licence: normaliseLicence(manifest.license ?? manifest.licenses),
      repository: repositoryUrl(manifest.repository),
    })
    const children = { ...packages[key].dependencies, ...packages[key].optionalDependencies }
    queue.push(...Object.keys(children).map((child) => ({ name: child, from: key })))
  }
  return [...visited.values()]
}

const goRowPattern = /^\| `([^`]+)` \| (.+?) \| (Direct|Transitive) \| (.+?) \| (.*) \|$/

// Parses rows of the table printed by scripts/go-dependencies.mjs.
export function parseGoRows(markdown) {
  return markdown.split('\n').flatMap((line) => {
    const match = goRowPattern.exec(line)
    if (!match) return []
    const [, modulePath, version, , licence] = match
    return [{ ecosystem: 'Go', name: modulePath, version, licence, repository: `https://${modulePath}` }]
  })
}

function escapeCell(value) {
  return String(value).replace(/\|/g, '\\|')
}

function renderGroups(packages) {
  return groupByLicence(packages).map(({ licence, packages: members }) => [
    `### ${escapeCell(licence)} (${members.length})`,
    '',
    '| Package | Version | Repository |',
    '| --- | --- | --- |',
    ...members.map((entry) => `| ${escapeCell(entry.name)} | ${escapeCell(entry.version)} | ${escapeCell(entry.repository)} |`),
    '',
  ].join('\n')).join('\n')
}

function renderCompatibility(flagged) {
  const lines = [
    '## AGPL compatibility',
    '',
    `Allowed licences: ${AGPL_COMPATIBLE_LICENCES.join(', ')}.`,
    '',
  ]
  if (flagged.length === 0) return [...lines, 'No dependency licence is outside this allow-list.', ''].join('\n')
  return [
    ...lines,
    `**Flagged: ${flagged.length} dependenc${flagged.length === 1 ? 'y' : 'ies'} with a licence outside the allow-list. The owner decides.**`,
    '',
    '| Ecosystem | Package | Version | Licence |',
    '| --- | --- | --- | --- |',
    ...flagged.map((entry) => `| ${entry.ecosystem} | ${escapeCell(entry.name)} | ${escapeCell(entry.version)} | ${escapeCell(entry.licence)} |`),
    '',
  ].join('\n')
}

export function renderNotices(packages) {
  const npm = packages.filter((entry) => entry.ecosystem === 'npm')
  const go = packages.filter((entry) => entry.ecosystem === 'Go')
  return [
    '# Third-party notices',
    '',
    'Generated by `node scripts/third-party-notices.mjs` from `package-lock.json`, each installed package manifest, and `node scripts/go-dependencies.mjs`. Do not edit by hand. Run `node scripts/third-party-notices.mjs --check` to verify this file is current.',
    '',
    '## Summary',
    '',
    '| Ecosystem | Packages |',
    '| --- | --- |',
    `| npm production | ${npm.length} |`,
    `| Go | ${go.length} |`,
    '',
    renderCompatibility(flaggedPackages(packages)),
    '## npm production dependencies',
    '',
    renderGroups(npm) || 'None.\n',
    '## Go modules',
    '',
    renderGroups(go) || 'None.\n',
  ].join('\n')
}

export function reportFlagged(flagged) {
  if (flagged.length === 0) return
  const bar = '!'.repeat(72)
  console.warn(bar)
  console.warn(`LICENCE REVIEW: ${flagged.length} dependenc${flagged.length === 1 ? 'y has' : 'ies have'} a licence outside the AGPL allow-list. The owner decides.`)
  for (const entry of flagged) console.warn(`  - [${entry.ecosystem}] ${entry.name}@${entry.version}: ${entry.licence}`)
  console.warn(bar)
}

function readManifest(directory) {
  const manifestPath = join(rootDirectory, directory, 'package.json')
  if (!existsSync(manifestPath)) throw new Error(`Missing installed manifest: ${manifestPath}. Run npm ci.`)
  return JSON.parse(readFileSync(manifestPath, 'utf8'))
}

function runGoInventory() {
  const result = spawnSync(process.execPath, [goInventoryScript], {
    cwd: rootDirectory, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
  })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`go-dependencies.mjs failed: ${result.stderr.trim()}`)
  return result.stdout
}

function main(argv) {
  const lock = JSON.parse(readFileSync(join(rootDirectory, 'package-lock.json'), 'utf8'))
  const packages = [
    ...collectNpmPackages(lock, (key) => readManifest(key)),
    ...parseGoRows(runGoInventory()),
  ]
  const markdown = renderNotices(packages)
  if (argv.includes('--check')) {
    const committed = existsSync(outputPath) ? readFileSync(outputPath, 'utf8').replace(/\r\n/g, '\n') : ''
    if (committed !== markdown) {
      console.error('docs/THIRD_PARTY_NOTICES.md is stale. Run node scripts/third-party-notices.mjs and commit the result.')
      process.exitCode = 1
    } else {
      console.log('docs/THIRD_PARTY_NOTICES.md is current.')
    }
  } else {
    writeFileSync(outputPath, markdown)
    console.log(`Wrote ${outputPath}`)
  }
  reportFlagged(flaggedPackages(packages))
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2))
}
