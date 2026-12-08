import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { parse } from 'yaml'

const workflowUrl = new URL('../.github/workflows/quality.yml', import.meta.url)
const source = await readFile(workflowUrl, 'utf8')
const workflow = parse(source)

assert.equal(workflow.name, 'Quality')
assert.deepEqual(Object.keys(workflow.on).sort(), ['pull_request', 'workflow_dispatch'], 'Only pull_request and workflow_dispatch triggers are allowed')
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
commandStep(windows, 'node scripts/install-m6-tools.mjs')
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

const performanceSteps = windows.steps.filter((step) => step.run?.includes('node scripts/measure-m2.mjs'))
assert.equal(performanceSteps.length, 1, 'Performance runs must be consecutive in one step')
const performance = performanceSteps[0]
assert.match(performance.run, /for \(\$run = 1; \$run -le 5; \$run\+\+\)/, 'Exactly five performance runs are required')
assert(performance.run.includes('node scripts/measure-m2.mjs --production --assert-targets --profile --output "docs/ci-perf-$run.json"'))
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
const kindLifecycle = textStep(linux, 'node scripts/kind-m6.mjs')
assert(kindLifecycle.run.includes("docker info --format '{{.CgroupVersion}}'"))
assert(!linux.steps.some((step) => step.run?.includes('install-m6-tools')), 'Ubuntu must not install Windows telemetry binaries')

const kindSource = await readFile(new URL('kind-m6.mjs', import.meta.url), 'utf8')
assert(kindSource.includes('kindest/node:v1.37.0@sha256:a1ed56cfb0e7b93589bdf97c8cd566405a265939e3620fc4f5de89adff580ae5'), 'kind node image must remain digest-pinned')

for (const command of ['docker build -t kubecanvas:m7 .', 'node scripts/container-smoke.mjs']) {
  assert.equal(commandStep(linux, command).if, "hashFiles('Dockerfile') != ''", 'Container steps activate only when the M7.5 Dockerfile exists')
}

const linuxCleanup = linux.steps.find((step) => step.if === 'always()' && step.run?.includes('kind delete cluster --name kubecanvas-m6'))
assert(linuxCleanup, 'Linux kind cleanup must always run')
assert(linuxCleanup.run.includes('docker rm --force'), 'Linux cleanup must remove leftover containers')
assert(linuxCleanup.run.includes('test -z "$(kind get clusters)"'), 'Linux cleanup must assert that no kind clusters remain')
assert(linuxCleanup.run.includes('test -z "$(docker ps --all --quiet)"'), 'Linux cleanup must assert that no containers remain')

console.log('Workflow static checks passed: triggers, permissions, official SHA-pinned actions, Windows M1-M7 gates, five performance runs, artifact retention, Ubuntu kind/container gates, and cleanup.')
