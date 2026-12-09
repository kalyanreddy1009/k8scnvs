// SPDX-License-Identifier: AGPL-3.0-only
import { rm } from 'node:fs/promises'
import type { ChildProcess } from 'node:child_process'
import { stopProcessTree } from './process'

export default async function globalTeardown() {
  const child = (globalThis as Record<string, unknown>).__m6EnvtestProcess as ChildProcess | undefined
  const directory = (globalThis as Record<string, unknown>).__m6EnvtestDirectory as string | undefined
  if (child && child.exitCode === null) {
    stopProcessTree(child)
    await Promise.race([
      new Promise((resolve) => child.once('exit', resolve)),
      new Promise((resolve) => setTimeout(resolve, 5000)),
    ])
    if (child.exitCode === null) child.kill('SIGKILL')
  }
  if (directory) await rm(directory, { recursive: true, force: true })
  delete process.env.K8SCNVS_ENVTEST_KUBECONFIG
  delete process.env.K8SCNVS_ENVTEST_ADMIN_KUBECONFIG
  delete process.env.K8SCNVS_ENVTEST_CONTEXT
  delete (globalThis as Record<string, unknown>).__m6EnvtestProcess
  delete (globalThis as Record<string, unknown>).__m6EnvtestDirectory
}
