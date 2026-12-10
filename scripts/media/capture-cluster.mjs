// SPDX-License-Identifier: AGPL-3.0-only
// Cluster scenes for the media capture: a temporary kind cluster, the local cluster helper and AI consent.
// Never sends anything to an AI provider: the final "Send to AI" button is never touched.
import { spawn } from 'node:child_process'
import { chmod, copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  OUT, ROOT, importFile, nav, openApp, record, shot, startServer,
} from './capture-lib.mjs'

const CLUSTER = 'k8scnvs-media'
const NODE_IMAGE = 'kindest/node:v1.37.0@sha256:a1ed56cfb0e7b93589bdf97c8cd566405a265939e3620fc4f5de89adff580ae5'
const NAMESPACE = 'boutique'
const CONTEXT = 'media-reader'
const AI_QUESTION = 'What does the cluster-settings ConfigMap configure?'
const TARGET_ZOOM = 0.45
const PORT_ARGS = ['--host', '127.0.0.1', '--port', '5191', '--strictPort', '--bypass-lock']

function run(command, args, { env = {}, input } = {}) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(command, args, { cwd: ROOT, env: { ...process.env, ...env }, windowsHide: true })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.on('error', reject)
    child.on('close', (status) => resolveRun({ status, stdout, stderr }))
    child.stdin.end(input ?? '')
  })
}

async function must(label, command, args, options) {
  const result = await run(command, args, options)
  if (result.status !== 0) throw new Error(`${label} failed (exit ${result.status}): ${result.stderr.trim().slice(0, 300)}`)
  return result.stdout
}

const RBAC = `apiVersion: v1
kind: Namespace
metadata:
  name: ${NAMESPACE}
---
apiVersion: v1
kind: ServiceAccount
metadata:
  name: k8scnvs-reader
  namespace: ${NAMESPACE}
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata:
  name: k8scnvs-reader
rules:
  - apiGroups: [""]
    resources: [pods, services, nodes, namespaces, configmaps, persistentvolumeclaims, persistentvolumes, serviceaccounts, resourcequotas, limitranges]
    verbs: [get, list, watch]
  - apiGroups: [apps]
    resources: [deployments, replicasets, statefulsets, daemonsets]
    verbs: [get, list, watch]
  - apiGroups: [batch]
    resources: [jobs, cronjobs]
    verbs: [get, list, watch]
  - apiGroups: [discovery.k8s.io]
    resources: [endpointslices]
    verbs: [get, list, watch]
  - apiGroups: [networking.k8s.io]
    resources: [ingresses, networkpolicies]
    verbs: [get, list, watch]
  - apiGroups: [storage.k8s.io]
    resources: [storageclasses]
    verbs: [get, list, watch]
  - apiGroups: [autoscaling]
    resources: [horizontalpodautoscalers]
    verbs: [get, list, watch]
  - apiGroups: [scheduling.k8s.io]
    resources: [priorityclasses]
    verbs: [get, list, watch]
  - apiGroups: [rbac.authorization.k8s.io]
    resources: [roles, rolebindings]
    verbs: [get, list, watch]
  - nonResourceURLs: [/api, "/api/*", /apis, "/apis/*", /version]
    verbs: [get]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata:
  name: k8scnvs-reader
subjects:
  - kind: ServiceAccount
    name: k8scnvs-reader
    namespace: ${NAMESPACE}
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: ClusterRole
  name: k8scnvs-reader
`

/** Fixture: the repo's testdata/folder manifests, scaled to differ from the desired YAML, plus an observed-only ConfigMap. */
async function prepareCluster(adminConfig) {
  const env = { KUBECONFIG: adminConfig }
  await must('apply RBAC', 'kubectl', ['apply', '-f', '-'], { env, input: RBAC })
  await must('apply fixtures', 'kubectl', ['apply', '-f', 'testdata/folder'], { env })
  await must('scale fixture', 'kubectl', ['scale', 'deployment/storefront', '-n', NAMESPACE, '--replicas=2'], { env })
  await must('observed-only ConfigMap', 'kubectl', ['create', 'configmap', 'cluster-settings', '-n', NAMESPACE, '--from-literal=mode=demo'], { env })
  await run('kubectl', ['rollout', 'status', 'deployment/storefront', '-n', NAMESPACE, '--timeout=120s'], { env })
}

/** Restricted, read-only kubeconfig (ServiceAccount token) written only into the scratch directory. */
async function writeReaderKubeconfig(adminConfig, path) {
  const env = { KUBECONFIG: adminConfig }
  const jsonpath = (expression) => must('read admin config', 'kubectl', ['config', 'view', '--raw', '--minify', '-o', `jsonpath=${expression}`], { env })
  const server = await jsonpath('{.clusters[0].cluster.server}')
  const authority = await jsonpath('{.clusters[0].cluster.certificate-authority-data}')
  const token = (await must('create token', 'kubectl', ['create', 'token', 'k8scnvs-reader', '-n', NAMESPACE, '--duration=1h'], { env })).trim()
  const config = `apiVersion: v1
kind: Config
current-context: ${CONTEXT}
clusters:
  - name: media
    cluster:
      server: ${server}
      certificate-authority-data: ${authority}
users:
  - name: reader
    user:
      token: ${token}
contexts:
  - name: ${CONTEXT}
    context:
      cluster: media
      user: reader
      namespace: ${NAMESPACE}
`
  await writeFile(path, config, { mode: 0o600 })
  await chmod(path, 0o600)
  return { token, authority }
}

/** Fail loudly if any secret material or local path appears in the visible page text. */
function privacyGuard(secrets, scratch) {
  const forbidden = [
    ...secrets, scratch, homedir(), userInfo().username, 'BEGIN CERTIFICATE', 'certificate-authority-data', 'Bearer ',
  ].filter((value) => value && value.length > 3)
  return async (page) => {
    const text = await page.evaluate(() => document.body.innerText)
    for (const value of forbidden) {
      if (text.includes(value)) throw new Error('Privacy check failed: sensitive text is visible on the page.')
    }
  }
}

export async function runClusterScenes(browser, wanted) {
  const scratch = await mkdtemp(join(process.env.K8SCNVS_MEDIA_SCRATCH ?? tmpdir(), 'k8scnvs-media-'))
  const adminConfig = join(scratch, 'admin.kubeconfig')
  const readerConfig = join(scratch, 'reader.kubeconfig')
  let stopServer
  let created = false
  try {
    await must('docker info', 'docker', ['info'])
    const existing = (await must('kind get clusters', 'kind', ['get', 'clusters'])).trim()
    if (existing && !existing.startsWith('No kind clusters')) throw new Error('Refusing to run: kind clusters already exist.')
    created = true
    await must('kind create cluster', 'kind', ['create', 'cluster', '--name', CLUSTER, '--image', NODE_IMAGE, '--kubeconfig', adminConfig, '--wait', '5m'])
    await prepareCluster(adminConfig)
    const { token, authority } = await writeReaderKubeconfig(adminConfig, readerConfig)
    const assertPrivate = privacyGuard([token, authority], scratch)

    process.env.K8SCNVS_AI_PROVIDER = 'ollama'
    process.env.K8SCNVS_AI_MODEL = 'llama3.2'
    stopServer = await startServer([join(ROOT, 'scripts/cluster-dev.mjs'), ...PORT_ARGS])

    await scenes({ browser, wanted, readerConfig, adminConfig, assertPrivate })
  } finally {
    await stopServer?.()
    if (created) {
      await run('kind', ['delete', 'cluster', '--name', CLUSTER, '--kubeconfig', adminConfig])
      const left = (await run('kind', ['get', 'clusters'])).stdout.trim()
      console.log(`kind get clusters: ${left || 'none'}`)
    }
    await rm(scratch, { recursive: true, force: true })
  }
}

async function loadSnapshot(page, readerConfig) {
  await importFile(page, 'testdata/folder/deployment.yaml')
  await nav(page, 'Cluster Explorer')
  await page.getByLabel('Choose kubeconfig file').setInputFiles(readerConfig)
  await page.getByText('Loaded 1 context without storing the kubeconfig.').waitFor()
  await sleep(800)
  await page.getByRole('button', { name: 'Read cluster snapshot', exact: true }).click()
  await page.getByText(/Observed \d+ resources from the selected API server\./).waitFor({ timeout: 60000 })
  await page.locator('.observed-node').first().waitFor()
  await sleep(1200)
}

/** Bring the observed graph into view and zoom out so every observed node fits (the canvas fits only on mount). */
async function showGraph(page) {
  const canvas = page.locator('.observed-graph-canvas').first()
  await canvas.scrollIntoViewIfNeeded()
  const box = await canvas.boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  for (let step = 0; step < 12; step += 1) {
    const zoom = await page.locator('.observed-graph-canvas .react-flow__viewport').first().evaluate((element) => {
      const match = /scale\(([\d.]+)\)/.exec(element.style.transform)
      return match ? Number(match[1]) : 1
    })
    if (zoom <= TARGET_ZOOM) break
    await page.mouse.wheel(0, 120)
    await sleep(250)
  }
  await page.mouse.move(640, 2)
  await sleep(600)
}

async function prepareAiConsent(page) {
  await page.locator('.ai-assistant-panel').scrollIntoViewIfNeeded()
  await sleep(600)
  const boxes = page.getByRole('checkbox', { name: /Include .*ConfigMap\/boutique\/cluster-settings in AI context/ })
  await boxes.first().check()
  await sleep(500)
  await page.getByLabel('Question for AI', { exact: true }).fill(AI_QUESTION)
  await sleep(800)
  await page.locator('.ai-assistant-form').scrollIntoViewIfNeeded()
  await sleep(600)
}

async function scenes({ browser, wanted, readerConfig, adminConfig, assertPrivate }) {
  let aiRequests = 0
  const open = async (theme) => {
    const { context, page } = await openApp(browser, theme)
    page.on('request', (request) => { if (request.url().includes('/v1/ai/complete')) aiRequests += 1 })
    return { context, page }
  }
  const capture = async (name, theme, prepare) => {
    const { context, page } = await open(theme)
    try {
      await loadSnapshot(page, readerConfig)
      await prepare(page)
      await assertPrivate(page)
      const size = await shot(page, `${name}-${theme}`)
      console.log(`screenshot ${name}-${theme}: ${(size / 1024).toFixed(0)} KB`)
    } finally { await context.close() }
  }
  for (const theme of ['dark', 'light']) {
    if (wanted('cluster-explorer')) await capture('cluster-explorer', theme, async (page) => {
      await showGraph(page)
      await sleep(800)
    })
    if (wanted('ai-consent')) await capture('ai-consent', theme, prepareAiConsent)
  }
  for (const name of ['cluster-explorer', 'ai-consent']) {
    if (wanted(name)) await copyFile(join(OUT, `${name}-dark.png`), join(OUT, `${name}.png`))
  }
  if (wanted('demo-ai')) {
    const { context, page } = await open('dark')
    try {
      await record(page, 'demo-ai', async () => { await loadSnapshot(page, readerConfig); await prepareAiConsent(page); await assertPrivate(page) })
    } finally { await context.close() }
  }
  if (wanted('demo-cluster-watch')) {
    const { context, page } = await open('dark')
    try {
      await record(page, 'demo-cluster-watch', async () => {
        await loadSnapshot(page, readerConfig)
        await page.locator('.cluster-drift').scrollIntoViewIfNeeded()
        await sleep(1500)
        await page.evaluate(() => window.scrollTo(0, 0))
        await page.getByRole('button', { name: 'Start watch', exact: true }).click()
        await page.locator('[data-watch-status]').filter({ hasText: /./ }).waitFor()
        await sleep(1000)
        await showGraph(page)
        await sleep(1500)
        const before = await page.locator('.observed-node').count()
        await must('scale for watch', 'kubectl', ['scale', 'deployment/storefront', '-n', NAMESPACE, '--replicas=4'], { env: { KUBECONFIG: adminConfig } })
        await page.waitForFunction((count) => document.querySelectorAll('.observed-node').length !== count, before, { timeout: 60000 })
        await sleep(1500)
        await page.locator('.cluster-drift').scrollIntoViewIfNeeded()
        await sleep(2000)
        await assertPrivate(page)
      }, { holdMs: 2500 })
    } finally { await context.close() }
  }
  if (aiRequests !== 0) throw new Error(`Unexpected AI request(s) from the browser: ${aiRequests}`)
  console.log('AI check: 0 requests to /v1/ai/complete; the Send to AI button was never used.')
}
