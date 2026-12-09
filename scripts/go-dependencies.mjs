// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const directReasons = {
  'github.com/prometheus/client_golang': 'Real Prometheus instrumentation for test-only telemetry fixtures.',
  'go.opentelemetry.io/otel': 'Real OpenTelemetry test-only metric instrumentation.',
  'go.opentelemetry.io/otel/exporters/otlp/otlpmetric/otlpmetrichttp': 'Real OTLP HTTP metric export for test-only collector integration.',
  'go.opentelemetry.io/otel/metric': 'Official OpenTelemetry metric instruments for test-only fixtures.',
  'go.opentelemetry.io/otel/sdk/metric': 'Official OpenTelemetry metric SDK and periodic export for test-only fixtures.',
  'golang.org/x/sys': 'Native Windows DACL, reparse-point and Job Object isolation APIs.',
  'golang.org/x/text': 'Unicode NFKC and format-character normalization for AI payload trust boundaries.',
  'helm.sh/helm/v3': 'Official Helm v3 chart loading, values and template rendering.',
  'k8s.io/api': 'Official Kubernetes API types for read-only observed resources and envtest fixtures.',
  'k8s.io/apimachinery': 'Official Kubernetes resource versions, watches and API machinery.',
  'k8s.io/client-go': 'Official discovery, Get/List/Watch and restrictive-RBAC cluster reads.',
  'sigs.k8s.io/controller-runtime': 'Official envtest control plane and restrictive test identities.',
  'sigs.k8s.io/kustomize/api': 'Official Kustomize bases, overlays, patches and transformations.',
  'sigs.k8s.io/kustomize/kyaml': 'Official Kustomize YAML filesystem and resource output support.',
  'sigs.k8s.io/yaml': 'Strict-envelope-compatible Kubernetes YAML decoding and rendered Secret redaction.',
}

function moduleRole(entry) {
  return entry.Indirect ? 'Transitive' : 'Direct'
}

function licence(text) {
  const normalized = text.replace(/\r/g, '').toLowerCase()
  if (normalized.includes('apache license') && normalized.includes('version 2.0')) return 'Apache-2.0'
  if (normalized.includes('mozilla public license') && normalized.includes('2.0')) return 'MPL-2.0'
  if (normalized.includes('gnu lesser general public license')) return 'LGPL (review exact version)'
  if (normalized.includes('gnu general public license')) return 'GPL (review exact version)'
  if (normalized.includes('permission is hereby granted, free of charge')) return 'MIT'
  if (normalized.includes('permission to use, copy, modify, and/or distribute')) return 'ISC'
  if (normalized.includes('redistribution and use in source and binary forms')) {
    return normalized.includes('neither the name') || normalized.includes('names of the contributors')
      ? 'BSD-3-Clause'
      : 'BSD-2-Clause'
  }
  if (normalized.includes('cc0 1.0 universal')) return 'CC0-1.0'
  return 'Unknown'
}

function moduleLicence(directory) {
  if (!directory || !existsSync(directory)) return 'Unknown'
  const candidates = readdirSync(directory).filter((name) => /^(?:license|licence|copying)(?:\.|$)/i.test(name))
  const detected = new Set()
  for (const candidate of candidates) {
    const value = licence(readFileSync(join(directory, candidate), 'utf8'))
    if (value !== 'Unknown') detected.add(value)
  }
  return detected.size === 1 ? [...detected][0] : detected.size > 1 ? [...detected].sort().join(' OR ') : 'Unknown'
}

function modules() {
  const edited = spawnSync('go', ['mod', 'edit', '-json'], { cwd: resolve('helper'), encoding: 'utf8' })
  if (edited.error) throw edited.error
  if (edited.status !== 0) throw new Error(`go mod edit failed: ${edited.stderr.trim()}`)
  const required = JSON.parse(edited.stdout).Require ?? []
  const paths = required.map((entry) => entry.Path)
  const result = spawnSync('go', ['list', '-m', '-json', ...paths], {
    cwd: resolve('helper'), encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
  })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`go list failed: ${result.stderr.trim()}`)
  return result.stdout.trim().split(/\n(?=\{\n)/).map((entry) => JSON.parse(entry)).filter((entry) => !entry.Main)
}

function markdown() {
  const rows = modules().map((entry) => {
    const replacement = entry.Replace
    const directory = replacement?.Dir ?? entry.Dir
    const version = replacement?.Version ?? entry.Version ?? 'unversioned replacement'
    const licenceValue = moduleLicence(directory)
    const reason = directReasons[entry.Path]
    return {
      path: entry.Path,
      version: entry.Version && replacement ? `${entry.Version} → ${version}` : version,
      role: moduleRole(entry),
      licence: licenceValue,
      reason: reason ?? (entry.Indirect
        ? 'Required transitively by the pinned helper module graph.'
        : 'Direct dependency of the pinned M6 cluster, telemetry, or AI helper.'),
    }
  }).sort((left, right) => left.path.localeCompare(right.path))
  const unknown = rows.filter((row) => row.licence === 'Unknown' || row.licence.includes('review'))
  if (unknown.length) {
    throw new Error(`Licence review required for: ${unknown.map((row) => `${row.path} (${row.licence})`).join(', ')}`)
  }
  return `# Go module inventory\n\nGenerated by \`node scripts/go-dependencies.mjs --output docs/M5_GO_DEPENDENCIES.md\` from \`go mod edit -json\`, \`go list -m -json\` for every declared requirement, and each module's bundled licence file. Transitive modules are pinned by \`helper/go.mod\` and \`helper/go.sum\`.\n\n| Module | Pinned version / replacement | Role | Licence | Why it is present |\n| --- | --- | --- | --- | --- |\n${rows.map((row) => `| \`${row.path}\` | ${row.version} | ${row.role} | ${row.licence} | ${row.reason} |`).join('\n')}\n`
}

if (process.argv.includes('--self-check')) {
  assert.equal(licence('Apache License\nVersion 2.0, January 2004'), 'Apache-2.0')
  assert.equal(licence('Permission is hereby granted, free of charge'), 'MIT')
  assert.equal(licence('Redistribution and use in source and binary forms\nNeither the name'), 'BSD-3-Clause')
  assert.equal(licence('Redistribution and use in source and binary forms\nRedistributions'), 'BSD-2-Clause')
  assert.equal(licence('unknown terms'), 'Unknown')
  assert.equal(moduleRole({ Indirect: false }), 'Direct')
  assert.equal(moduleRole({ Indirect: true }), 'Transitive')
  console.log('Go dependency licence classifier self-check passed')
} else {
  const output = markdown()
  const index = process.argv.indexOf('--output')
  if (index >= 0) {
    writeFileSync(resolve(process.argv[index + 1]), output)
    console.log(`Wrote ${process.argv[index + 1]}`)
  } else {
    process.stdout.write(output)
  }
}
