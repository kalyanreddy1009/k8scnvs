// SPDX-License-Identifier: AGPL-3.0-only
// Records the real k8scnvs app into APNG demos and PNG screenshots under docs/media.
// Usage: node scripts/media/capture-demo.mjs [--no-build] [--cluster] [--only=name,name]
// --cluster also records the cluster, watch and AI-consent media against a temporary kind cluster (needs Docker).
import { mkdir } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  OUT, ensureBuild, importFile, launch, nav, openApp, record, shot, startHelperDev, startPreview, waitGraphReady,
} from './capture-lib.mjs'

const MISMATCH = 'testdata/selector-mismatch.yaml'
const FOLDER = 'testdata/folder'
const HELM_CHART = 'testdata/render/helm/storefront'
const only = (process.argv.find((a) => a.startsWith('--only=')) ?? '').slice(7).split(',').filter(Boolean)
const withCluster = process.argv.includes('--cluster')
const wanted = (name) => only.length === 0 || only.includes(name)

async function withApp(browser, theme, body) {
  const { context, page } = await openApp(browser, theme)
  try { return await body(page) } finally { await context.close() }
}

async function findInEditor(page, text) {
  const editor = page.locator('.monaco-editor .native-edit-context')
  await editor.focus()
  await editor.press('Control+f')
  const find = page.getByRole('textbox', { name: 'Find', exact: true })
  await find.fill(text)
  await find.press('Enter')
  await find.press('Escape')
  await sleep(300)
}

/** Select the word "missing" in `app: missing` and type the repair. */
async function repairSelector(page) {
  await findInEditor(page, 'app: missing')
  const editor = page.locator('.monaco-editor .native-edit-context')
  await editor.press('ArrowRight')
  await editor.press('Control+Shift+ArrowLeft')
  await sleep(500)
  await page.keyboard.type('storefront', { delay: 90 })
}

async function openLesson(page) {
  await nav(page, 'Learning Lab')
  await page.getByRole('button', { name: /^(Start lesson|Resume lesson)$/ }).click()
  await sleep(700)
}

async function openHelmRender(page) {
  await nav(page, 'Helm Explorer')
  await page.getByLabel('Choose Helm chart folder').setInputFiles(HELM_CHART)
  await page.getByLabel('Release name').waitFor()
  await page.getByLabel('Namespace', { exact: true }).fill('boutique')
  await page.getByLabel('Kubernetes version').fill('1.34.0')
  await page.getByLabel('API versions').fill('apps/v1')
  await page.getByRole('button', { name: 'Render chart', exact: true }).click()
  await page.locator('.render-results').filter({ hasText: 'Rendered' }).waitFor({ timeout: 60000 })
  await sleep(600)
}

const VIEWS = ['network', 'workload', 'namespace', 'application']

const recordings = {
  async 'demo-overview'(browser) {
    await withApp(browser, 'dark', (page) => record(page, 'demo-overview', async () => {
      await sleep(900)
      await importFile(page, MISMATCH)
      await sleep(1300)
      await page.locator('[data-id="/Service/boutique/storefront"]').click()
      await sleep(1500)
      await page.keyboard.press('Escape')
      await repairSelector(page)
      await sleep(1500)
      await page.getByRole('button', { name: 'Switch to light theme' }).click()
      await sleep(1500)
      await page.getByRole('button', { name: 'Switch to dark theme' }).click()
    }, { holdMs: 1500 }))
  },
  async 'demo-import'(browser) {
    await withApp(browser, 'dark', (page) => record(page, 'demo-import', async () => {
      await sleep(900)
      await page.getByLabel('Choose a folder to import').setInputFiles(FOLDER)
      await page.getByRole('tab', { name: 'folder/deployment.yaml' }).waitFor()
      await waitGraphReady(page)
      await sleep(1800)
      await page.getByRole('tab', { name: 'folder/service.yaml' }).click()
    }))
  },
  async 'demo-edit-validate'(browser) {
    await withApp(browser, 'dark', (page) => record(page, 'demo-edit-validate', async () => {
      await importFile(page, MISMATCH)
      await sleep(1800)
      await repairSelector(page)
      await sleep(1500)
    }))
  },
  async 'demo-views'(browser) {
    await withApp(browser, 'dark', (page) => record(page, 'demo-views', async () => {
      await sleep(700)
      for (const view of VIEWS) {
        await page.getByLabel('Graph view').selectOption(view)
        await waitGraphReady(page)
        await sleep(600)
      }
    }, { holdMs: 1200 }))
  },
  async 'demo-theme'(browser) {
    await withApp(browser, 'dark', (page) => record(page, 'demo-theme', async () => {
      await sleep(1200)
      await page.getByRole('button', { name: 'Switch to light theme' }).click()
      await sleep(1800)
      await page.getByRole('button', { name: 'Switch to dark theme' }).click()
      await sleep(1200)
    }, { holdMs: 1000 }))
  },
  async 'demo-learning'(browser) {
    await withApp(browser, 'dark', (page) => record(page, 'demo-learning', async () => {
      await sleep(600)
      await openLesson(page)
      for (const tab of ['Concept', 'Example YAML', 'Live diagram', 'Resources', 'Execution flow']) {
        await page.getByRole('tab', { name: tab, exact: true }).click()
        await sleep(1100)
        await page.getByRole('button', { name: 'Mark part complete', exact: true }).click()
        await sleep(500)
      }
    }))
  },
}

async function recordHelm(browser) {
  await withApp(browser, 'dark', (page) => record(page, 'demo-helm', async () => {
    await sleep(600)
    await openHelmRender(page)
    await sleep(1500)
  }))
}

const statics = {
  'app-overview': async () => {},
  'editor-validation': async (page) => { await importFile(page, MISMATCH); await findInEditor(page, 'app: missing') },
  inspector: async (page) => {
    await page.locator('[data-id="/Service/boutique/storefront"]').click()
    await page.getByRole('complementary', { name: 'Selection inspector' }).waitFor()
    await page.getByRole('tab', { name: 'Relationships', exact: true }).click()
  },
  search: async (page) => {
    await page.keyboard.press('Control+k')
    await page.locator('.palette-search input').fill('service')
  },
  examples: async (page) => {
    await page.getByLabel('Import files').click()
    await page.getByRole('button', { name: 'Example projects', exact: true }).click()
    await page.locator('.graph-thumbnail svg').nth(4).waitFor()
  },
  'editor-beside': async (page) => {
    await page.getByRole('button', { name: 'Editor beside the diagram' }).click()
    await page.getByRole('button', { name: 'Fit view' }).click()
    await waitGraphReady(page)
  },
  'export-menu': async (page) => { await page.getByLabel('Export project and diagram').click() },
  projects: async (page) => {
    await page.getByRole('button', { name: 'Manage saved projects' }).click()
    await page.getByRole('dialog', { name: 'Saved projects' }).waitFor()
  },
  'learning-lab': async (page) => {
    await openLesson(page)
    await page.getByRole('tab', { name: 'Live diagram', exact: true }).click()
    await sleep(1200)
  },
  'simulation-lab': async (page) => {
    await nav(page, 'Simulation Lab')
    await page.getByLabel('Desired replicas').fill('5')
    await sleep(800)
  },
}

const helperStatics = {
  ...(withCluster ? {} : { 'cluster-explorer': async (page) => { await nav(page, 'Cluster Explorer'); await sleep(800) } }),
  'helm-explorer': openHelmRender,
}

/** The guides show one picture per screen, in the dark theme. demo-theme shows the light one. */
async function captureStatics(browser, table) {
  for (const [name, prepare] of Object.entries(table)) {
    if (!wanted(name)) continue
    await withApp(browser, 'dark', async (page) => {
      await prepare(page)
      const size = await shot(page, name)
      console.log(`screenshot ${name}: ${(size / 1024).toFixed(0)} KB`)
    })
  }
}

await mkdir(OUT, { recursive: true })
if (!process.argv.includes('--no-build')) ensureBuild()
const browser = await launch()
try {
  let stop = await startPreview()
  try {
    for (const [name, run] of Object.entries(recordings)) if (wanted(name)) await run(browser)
    await captureStatics(browser, statics)
  } finally { await stop() }

  // Helm and Cluster Explorer need the local helper, which only the dev launcher pairs.
  if (['demo-helm', 'helm-explorer', ...(withCluster ? [] : ['cluster-explorer'])].some(wanted)) {
    stop = await startHelperDev()
    try {
      if (wanted('demo-helm')) await recordHelm(browser)
      await captureStatics(browser, helperStatics)
    } finally { await stop() }
  }
  if (withCluster) {
    const { runClusterScenes } = await import('./capture-cluster.mjs')
    await runClusterScenes(browser, wanted)
  }
} finally {
  await browser.close()
}
