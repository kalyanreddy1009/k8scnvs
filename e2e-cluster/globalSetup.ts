// SPDX-License-Identifier: AGPL-3.0-only
import { spawn } from 'node:child_process'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import globalTeardown from './globalTeardown'

export default async function globalSetup() {
  const directory = await mkdtemp(join(tmpdir(), 'k8scnvs-m6-e2e-'))
  const readyFile = join(directory, 'ready.json')
  const child = spawn('go', ['run', './cmd/envtest-fixture', '--ready-file', readyFile], {
    cwd: resolve('helper'),
    stdio: 'ignore',
  })
  ;(globalThis as Record<string, unknown>).__m6EnvtestProcess = child
  ;(globalThis as Record<string, unknown>).__m6EnvtestDirectory = directory
  const deadline = Date.now() + 120_000
  try {
    while (Date.now() < deadline) {
      try {
        const ready = JSON.parse(await readFile(readyFile, 'utf8')) as { kubeconfigPath: string; adminKubeconfigPath: string; context: string }
        process.env.K8SCNVS_ENVTEST_KUBECONFIG = ready.kubeconfigPath
        process.env.K8SCNVS_ENVTEST_ADMIN_KUBECONFIG = ready.adminKubeconfigPath
        process.env.K8SCNVS_ENVTEST_CONTEXT = ready.context
        return
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
      if (child.exitCode !== null) throw new Error(`envtest fixture exited with code ${child.exitCode}`)
      await new Promise((resolveWait) => setTimeout(resolveWait, 250))
    }
    throw new Error('envtest fixture did not become ready within 120 seconds')
  } catch (error) {
    await globalTeardown()
    throw error
  }
}
