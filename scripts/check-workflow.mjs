// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { parse } from 'yaml'

const workflowUrl = new URL('../.github/workflows/quality.yml', import.meta.url)
const source = await readFile(workflowUrl, 'utf8')
const workflow = parse(source)

assert.equal(workflow.name, 'Quality')
assert.deepEqual(Object.keys(workflow.on).sort(), ['pull_request', 'workflow_call', 'workflow_dispatch'], 'Only pull_request, workflow_call and workflow_dispatch triggers are allowed')
assert.deepEqual(workflow.permissions, { contents: 'read' }, 'Workflow permissions must be read-only')
assert(!/\$\{\{\s*secrets\./i.test(source), 'Workflow must not read repository secrets')
assert(!/\becho\b[^\n]*(?:secret|token|password|credential|kubeconfig)/i.test(source), 'Workflow must not echo credentials')

const jobs = workflow.jobs
assert.deepEqual(Object.keys(jobs), ['windows-quality', 'linux-integration'])
const windows = jobs['windows-quality']
const linux = jobs['linux-integration']
assert.equal(windows['runs-on'], 'windows-latest')
assert.equal(linux['runs-on'], 'ubuntu-latest')

const actionPins = {
  'actions/checkout': '3d3c42e5aac5ba805825da76410c181273ba90b1',
  'actions/setup-node': '8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce',
  'actions/setup-go': 'd8cbb8045d7f43706b9177cceb36c1f91a6644d5',
  'actions/upload-artifact': 'cf430e030ddbb5b0abf93d22962f4752f3646cd9',
  'docker/setup-qemu-action': '99012661954931238ded8c8b007157a8430204e1',
  'docker/setup-buildx-action': 'f87e5991a6d7451dcb8d9637bfbc97413f497069',
  'docker/login-action': '8aa5831fb8d48d8f76594c7ddde61ae58019f550',
  'docker/build-push-action': 'c3c9e263c25d99ce0380d002d59b67737d91b0dc',
  'peter-evans/dockerhub-description': '1b9a80c056b620d92cedb9d9b5a223409c68ddfa',
}

for (const [jobName, job] of Object.entries(jobs)) {
  assert(Number.isInteger(job['timeout-minutes']) && job['timeout-minutes'] > 0, `${jobName} needs a positive timeout`)
  for (const step of job.steps) {
    if (!step.uses) continue
    const match = /^([a-z-]+\/[a-z-]+)@([0-9a-f]{40})$/.exec(step.uses)
    assert(match, `${jobName}: every action must use a full commit SHA`)
    const [action, sha] = match.slice(1)
    assert.equal(actionPins[action], sha, `${jobName}: unapproved action or incorrect pin: ${action}`)
  }
}

function actionStep(job, action) {
  const step = job.steps.find((candidate) => candidate.uses?.startsWith(`${action}@`))
  assert(step, `Missing ${action}`)
  return step
}

for (const job of [windows, linux]) {
  actionStep(job, 'actions/checkout')
  assert.equal(actionStep(job, 'actions/setup-node').with['node-version'], '26.13.1')
  assert.equal(actionStep(job, 'actions/setup-go').with['go-version'], '1.27.4')
}

function commandStep(job, command) {
  const step = job.steps.find((candidate) => candidate.run?.trim() === command)
  assert(step, `Missing exact command: ${command}`)
  return step
}

function textStep(job, text) {
  const step = job.steps.find((candidate) => candidate.run?.includes(text))
  assert(step, `Missing command fragment: ${text}`)
  return step
}

for (const step of windows.steps.filter((candidate) => candidate.run)) assert.equal(step.shell, 'pwsh', `Windows step must use pwsh: ${step.name}`)
for (const step of linux.steps.filter((candidate) => candidate.run)) assert.equal(step.shell, 'bash', `Linux step must use bash: ${step.name}`)

commandStep(windows, 'npm ci')
assert.equal(commandStep(windows, 'go mod download')['working-directory'], 'helper')
commandStep(windows, 'node scripts/install-test-tools.mjs')
commandStep(windows, 'npx playwright install chromium')
const envtest = textStep(windows, 'go install sigs.k8s.io/controller-runtime/tools/setup-envtest@v0.25.3')
assert.match(envtest.run, /use --verify -p path 1\.37\.0/)
assert.match(envtest.run, /KUBEBUILDER_ASSETS=/)

for (const command of [
  'npm test',
  'npm run typecheck',
  'npm run lint',
  'npm run build',
  'npm run test:bundle',
  'npm audit --omit=dev',
  'node scripts/check-workflow.mjs',
  'npm run fmt:go',
  'npm run vet:go',
  'npm run test:go',
  'npm run test:e2e',
  'npm run test:e2e:helper',
  'npm run test:e2e:cluster',
  'npm run test:e2e:telemetry',
  'npm run test:e2e:ai',
]) commandStep(windows, command)

assert(!windows.steps.some((step) => /test:go:race|go test[^\n]*\s-race/.test(step.run ?? '')), 'Do not invoke the Go race detector on this job')

const performanceSteps = windows.steps.filter((step) => step.run?.includes('node scripts/measure-performance.mjs'))
assert.equal(performanceSteps.length, 1, 'Performance runs must be consecutive in one step')
const performance = performanceSteps[0]
assert.match(performance.run, /for \(\$run = 1; \$run -le 5; \$run\+\+\)/, 'Exactly five performance runs are required')
assert(performance.run.includes('node scripts/measure-performance.mjs --production --assert-targets --profile --output "docs/ci-perf-$run.json"'))
assert(performance.run.includes('if ($LASTEXITCODE -ne 0)'), 'A failed performance run must stop the loop')

const uploads = windows.steps.filter((step) => step.uses?.startsWith('actions/upload-artifact@'))
assert(uploads.length > 0, 'Performance artifacts must be uploaded')
for (const upload of uploads) assert(Number.isInteger(upload.with['retention-days']) && upload.with['retention-days'] > 0, 'Every artifact needs finite retention')
const performanceArtifact = uploads.find((step) => step.with.path === 'docs/ci-perf-*.json')
assert(performanceArtifact, 'Performance JSON and CPU profile glob is missing')
assert.equal(performanceArtifact.with['retention-days'], 14)
assert.equal(performanceArtifact.if, 'always()')
assert(windows.steps.indexOf(performanceArtifact) > windows.steps.indexOf(performance))
assert(windows.steps.some((step) => step.if === 'always()' && step.run?.includes('Remove-Item')), 'Windows cleanup must always run')

assert.equal(commandStep(linux, 'go mod download')['working-directory'], 'helper')
const kindInstall = textStep(linux, 'https://github.com/kubernetes-sigs/kind/releases/download/v0.33.0/kind-linux-amd64')
assert(kindInstall.run.includes('aee6151561422756b764a4ae28e7f44cda5af5a9eead3cc9985112b1de8d8e0d'))
assert(kindInstall.run.includes('sha256sum --check --strict'))
const kindLifecycle = textStep(linux, 'node scripts/kind.mjs')
assert(kindLifecycle.run.includes("docker info --format '{{.CgroupVersion}}'"))
assert(!linux.steps.some((step) => step.run?.includes('install-test-tools')), 'Ubuntu must not install Windows telemetry binaries')

const kindSource = await readFile(new URL('kind.mjs', import.meta.url), 'utf8')
assert(kindSource.includes('kindest/node:v1.37.0@sha256:a1ed56cfb0e7b93589bdf97c8cd566405a265939e3620fc4f5de89adff580ae5'), 'kind node image must remain digest-pinned')

for (const command of ['docker build -t k8scnvs:ci .', 'node scripts/container-smoke.mjs']) {
  assert.equal(commandStep(linux, command).if, "hashFiles('Dockerfile') != ''", 'Container steps activate only when the Dockerfile exists')
}

const linuxCleanup = linux.steps.find((step) => step.if === 'always()' && step.run?.includes('kind delete cluster --name k8scnvs-kind'))
assert(linuxCleanup, 'Linux kind cleanup must always run')
assert(linuxCleanup.run.includes('docker rm --force'), 'Linux cleanup must remove leftover containers')
assert(linuxCleanup.run.includes('test -z "$(kind get clusters)"'), 'Linux cleanup must assert that no kind clusters remain')
assert(linuxCleanup.run.includes('test -z "$(docker ps --all --quiet)"'), 'Linux cleanup must assert that no containers remain')


// Release workflow contract.
const releaseSource = await readFile(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8')
const release = parse(releaseSource)
assert.equal(release.name, 'Release')
assert(release.permissions && typeof release.permissions === 'object', 'release.yml needs a top-level permissions block')
assert.equal(release.jobs.publish.permissions?.contents, 'write', 'publish needs contents: write')
assert.deepEqual(Object.keys(release.jobs), ['quality', 'plan', 'publish'])
assert.equal(release.jobs.quality.uses, './.github/workflows/quality.yml', 'release must reuse the quality workflow')
assert.deepEqual([release.jobs.plan.needs].flat(), ['quality'], 'plan must need quality')
assert.deepEqual([release.jobs.publish.needs].flat(), ['plan'], 'publish must need plan (and so quality)')
for (const [jobName, job] of Object.entries(release.jobs)) {
  for (const step of job.steps ?? []) {
    if (!step.uses) continue
    const match = /^([a-z0-9-]+\/[a-z0-9-]+)@([0-9a-f]{40})$/.exec(step.uses)
    assert(match, `release ${jobName}: every action must use a full commit SHA`)
    assert.equal(actionPins[match[1]], match[2], `release ${jobName}: unapproved action or incorrect pin: ${match[1]}`)
  }
}
const secretUsers = release.jobs.publish.steps.filter((step) => /secrets\.DOCKERHUB_/.test(JSON.stringify(step)))
assert.equal(secretUsers.length, 2, 'DOCKERHUB secrets belong only in the login and description steps')
assert(secretUsers.every((step) => step.uses?.startsWith('docker/login-action@') || step.uses?.startsWith('peter-evans/dockerhub-description@')), 'DOCKERHUB secrets leaked into another step')
assert(!/secrets\.DOCKERHUB_/.test(JSON.stringify({ ...release, jobs: { quality: release.jobs.quality, plan: release.jobs.plan } })), 'plan must not read DOCKERHUB secrets')
const hubStep = release.jobs.publish.steps.find((step) => step.uses?.startsWith('peter-evans/dockerhub-description@'))
assert.equal(hubStep['continue-on-error'], true, 'Docker Hub description failure must only warn')
assert(release.jobs.publish.steps.some((step) => step.run?.includes('chore(release): v') && step.run.includes('[skip ci]')), 'Release commit must contain [skip ci]')
const build = release.jobs.publish.steps.find((step) => step.uses?.startsWith('docker/build-push-action@'))
assert.equal(build.with.provenance, 'mode=max')
assert.equal(build.with.sbom, true)
assert.equal(build.with.platforms, 'linux/amd64,linux/arm64')

console.log('Workflow static checks passed: triggers, permissions, official SHA-pinned actions, Windows gates, five performance runs, artifact retention, Ubuntu kind/container gates, and cleanup.')
