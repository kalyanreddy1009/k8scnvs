// SPDX-License-Identifier: AGPL-3.0-only
import { isReleaseCommit, parseCommit } from './conventional.mjs'

export const IMAGE = 'docker.io/kalyanreddy1009/k8scnvs'
export const HUB_REPO = 'kalyanreddy1009/k8scnvs'
export const GITHUB_URL = 'https://github.com/kalyanreddy1009/k8scnvs'
export const PLATFORMS = 'linux/amd64, linux/arm64'
export const MARKER_NAMES = ['RELEASE-BANNER', 'WHATS-NEW', 'RELEASE-HISTORY', 'DOCKER-IMAGE', 'IMAGE-VERSIONS']
export const VERSION_TABLE_ROWS = 9
const PENDING = 'Release pending: v1.0.0 will be the first published image.'
const GROUPS = [
  ['breaking', 'Breaking changes'],
  ['features', 'Features'],
  ['fixes', 'Fixes'],
  ['performance', 'Performance'],
]

export function emptyReleases() {
  return { schemaVersion: 1, image: IMAGE, releases: [] }
}

// Commit subjects are contributor-controlled: drop HTML and markdown-link syntax so they can
// neither inject README markers nor render markup on GitHub or Docker Hub.
export function sanitizeHighlight(text) {
  return text.replace(/[<>[\]`]/g, '').replace(/\s+/g, ' ').trim()
}

export function buildHighlights(commits) {
  const highlights = { breaking: [], features: [], fixes: [], performance: [] }
  for (const commit of commits) {
    if (isReleaseCommit(commit.subject)) continue
    const parsed = parseCommit(commit.subject, commit.body)
    const text = sanitizeHighlight(parsed.scope ? `${parsed.scope}: ${parsed.description}` : parsed.description)
    if (parsed.breaking) highlights.breaking.push(text)
    if (parsed.type === 'feat') highlights.features.push(text)
    else if (parsed.type === 'fix') highlights.fixes.push(text)
    else if (parsed.type === 'perf') highlights.performance.push(text)
  }
  return highlights
}

export function versionTags(version) {
  const [major, minor] = version.split('.')
  return [version, `${major}.${minor}`, major, 'latest']
}

export function addRelease(data, { version, date, digest, commits }) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`Invalid version: ${version}`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`Invalid date: ${date}`)
  if (digest !== 'unknown' && !/^sha256:[0-9a-f]{64}$/.test(digest)) throw new Error(`Invalid digest: ${digest}`)
  if (data.releases.some((release) => release.version === version)) throw new Error(`Release ${version} already exists`)
  const entry = {
    version,
    date,
    digest,
    tags: versionTags(version),
    highlights: buildHighlights(commits),
    commitCount: commits.filter((commit) => !isReleaseCommit(commit.subject)).length,
  }
  return { ...data, releases: [entry, ...data.releases] }
}

const countHighlights = (release) => GROUPS.reduce((total, [key]) => total + release.highlights[key].length, 0)
// "43 features · 61 fixes · 5 performance": readable in a table cell, empty groups omitted.
export const summarizeHighlights = (release) =>
  GROUPS.filter(([key]) => release.highlights[key].length > 0)
    .map(([key, title]) => `${release.highlights[key].length} ${title.toLowerCase()}`)
    .join(' · ') || 'Maintenance'
const shortDigest = (digest) => (digest === 'unknown' ? 'unknown' : digest.slice(0, 19))
const pull = (version) => `docker pull ${IMAGE}:${version}`

function highlightLines(release, heading) {
  const lines = []
  for (const [key, label] of GROUPS) {
    const items = release.highlights[key]
    if (items.length === 0) continue
    lines.push(`${heading} ${label}`, '', ...items.map((item) => `- ${item}`), '')
  }
  if (lines.length === 0) lines.push('No user-facing changes were recorded for this release.', '')
  return lines
}

function banner(data) {
  const badges = [
    `[![Docker image version](https://img.shields.io/docker/v/${HUB_REPO}?sort=semver&label=image)](https://hub.docker.com/r/${HUB_REPO})`,
    `[![Docker image size](https://img.shields.io/docker/image-size/${HUB_REPO}/latest)](https://hub.docker.com/r/${HUB_REPO})`,
    `[![Docker pulls](https://img.shields.io/docker/pulls/${HUB_REPO})](https://hub.docker.com/r/${HUB_REPO})`,
  ].join(' ')
  const latest = data.releases[0]
  const headline = latest ? `**Latest release: v${latest.version}** (${latest.date})` : `**${PENDING}**`
  return [headline, '', badges]
}

function whatsNew(data) {
  const latest = data.releases[0]
  if (!latest) return [PENDING]
  return [`### What's new in v${latest.version}`, '', ...highlightLines(latest, '####')].slice(0, -1)
}

function history(data) {
  if (data.releases.length === 0) return [PENDING]
  const lines = data.releases.slice(0, VERSION_TABLE_ROWS).map((release) => `- **v${release.version}** (${release.date}): ${countHighlights(release)} highlights, ${release.commitCount} commits`)
  return [...lines, '', 'Full history: [CHANGELOG.md](CHANGELOG.md).']
}

function dockerImage(data) {
  const latest = data.releases[0]
  if (!latest) return [PENDING, '', `Image: \`${IMAGE}\``]
  return [
    `Current version: **v${latest.version}**`,
    '',
    '```sh',
    `docker pull ${IMAGE}:latest`,
    `docker pull ${IMAGE}:${latest.version}`,
    `docker run --rm -p 127.0.0.1:8080:8080 ${IMAGE}:${latest.version}`,
    '```',
    '',
    `- Digest: \`${latest.digest}\``,
    `- Platforms: ${PLATFORMS}`,
    `- Tags: ${latest.tags.map((tag) => `\`${tag}\``).join(', ')}`,
    '',
    'Publish the port only to `127.0.0.1`. See [docs/CONTAINER.md](docs/CONTAINER.md) for details.',
  ]
}

function imageVersions(data) {
  if (data.releases.length === 0) return [PENDING]
  const rows = data.releases.slice(0, VERSION_TABLE_ROWS).map((release, index) => {
    const label = index === 0 ? `**v${release.version}** (latest)` : `v${release.version}`
    return `| ${label} | ${release.date} | \`${shortDigest(release.digest)}\` | \`${pull(release.version)}\` | ${summarizeHighlights(release)} |`
  })
  return ['| Version | Date | Digest | Pull command | Highlights |', '| --- | --- | --- | --- | --- |', ...rows]
}

const RENDERERS = {
  'RELEASE-BANNER': banner,
  'WHATS-NEW': whatsNew,
  'RELEASE-HISTORY': history,
  'DOCKER-IMAGE': dockerImage,
  'IMAGE-VERSIONS': imageVersions,
}

export function renderBlock(name, data) {
  return RENDERERS[name](data).join('\n')
}

export function replaceBlock(text, name, content) {
  const start = `<!-- ${name}:START -->`
  const end = `<!-- ${name}:END -->`
  const startIndex = text.indexOf(start)
  const endIndex = text.indexOf(end)
  if (startIndex === -1 || endIndex === -1 || endIndex < startIndex) {
    throw new Error(`Missing marker pair ${start} ... ${end}; add it to the file before rendering`)
  }
  return `${text.slice(0, startIndex + start.length)}\n${content}\n${text.slice(endIndex)}`
}

export function renderReadme(text, data) {
  return MARKER_NAMES.reduce((current, name) => replaceBlock(current, name, renderBlock(name, data)), text)
}

export function renderChangelog(data) {
  const lines = [
    '# Changelog',
    '',
    'All notable changes to k8scnvs are documented here. This file is generated from `docs/releases.json` on every release.',
    'The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).',
    '',
    '## [Unreleased]',
    '',
  ]
  if (data.releases.length === 0) lines.push(`${PENDING}`, '')
  const sections = [['breaking', 'Changed (breaking)'], ['features', 'Added'], ['fixes', 'Fixed'], ['performance', 'Performance']]
  for (const release of data.releases) {
    lines.push(`## [${release.version}] - ${release.date}`, '')
    let any = false
    for (const [key, label] of sections) {
      if (release.highlights[key].length === 0) continue
      any = true
      lines.push(`### ${label}`, '', ...release.highlights[key].map((item) => `- ${item}`), '')
    }
    if (!any) lines.push('No user-facing changes were recorded.', '')
  }
  return `${lines.join('\n').replace(/\n+$/, '')}\n`
}

export function renderDockerHub(data) {
  const latest = data.releases[0]
  const version = latest ? latest.version : 'latest'
  const lines = [
    '# k8scnvs',
    '',
    'k8scnvs is a visual Kubernetes canvas: design, inspect and understand manifests, Helm charts and clusters as a graph, in your browser, with everything running on your own machine.',
    '',
    '## Quick start',
    '',
    '```sh',
    `docker run --rm -p 127.0.0.1:8080:8080 ${IMAGE}:${version}`,
    '```',
    '',
    'Then open <http://127.0.0.1:8080>.',
    '',
    '## Security note',
    '',
    'Publish the port only to `127.0.0.1`, as shown above. Do not expose k8scnvs on a public or shared network interface.',
    '',
    '## Releases',
    '',
    ...imageVersions(data),
    '',
  ]
  if (latest) lines.push(`### What's new in v${latest.version}`, '', ...highlightLines(latest, '####'))
  lines.push(
    '## Licence',
    '',
    'AGPL-3.0-only. A commercial licence is available for use that does not fit the AGPL.',
    '',
    `Source code, documentation and issues: ${GITHUB_URL}`,
    '',
  )
  return `${lines.join('\n').replace(/\n+$/, '')}\n`
}
