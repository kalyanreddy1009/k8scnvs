// SPDX-License-Identifier: AGPL-3.0-only
import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { stopProcessTree } from '../e2e-cluster/process'
import { AI_MODEL } from './fixture'

const APP_ORIGIN = 'http://127.0.0.1:5177'

interface AppLifecycle {
  cleanup: () => Promise<void>
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolveWait) => setTimeout(resolveWait, milliseconds))
}

export async function startAIApp(): Promise<AppLifecycle> {
  const directory = await mkdtemp(join(tmpdir(), 'k8scnvs-m6-ai-app-'))
  const environment: NodeJS.ProcessEnv = {
    ...process.env,
    K8SCNVS_AI_PROVIDER: 'ollama',
    K8SCNVS_AI_MODEL: AI_MODEL,
    TEMP: directory,
    TMP: directory,
    TMPDIR: directory,
  }
  delete environment.K8SCNVS_AI_API_KEY
  const child: ChildProcess = spawn(process.execPath, [
    resolve('scripts/cluster-dev.mjs'),
    '--host', '127.0.0.1', '--port', '5177', '--strictPort', '--bypass-lock',
  ], {
    cwd: resolve('.'),
    env: environment,
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  let output = ''
  let settled = false
  let exitCode: number | null = null
  const appendOutput = (chunk: Buffer) => {
    output = `${output}${chunk.toString('utf8')}`.slice(-16 * 1024)
  }
  child.stdout?.on('data', appendOutput)
  child.stderr?.on('data', appendOutput)
  const exited = new Promise<void>((resolveExit) => {
    child.once('error', () => {
      if (!child.pid) {
        settled = true
        resolveExit()
      }
    })
    child.once('exit', (code) => {
      settled = true
      exitCode = code
      resolveExit()
    })
  })

  const terminate = (force: boolean) => {
    if (settled || !child.pid) return
    if (process.platform === 'win32') {
      stopProcessTree(child)
      return
    }
    try {
      process.kill(-child.pid, force ? 'SIGKILL' : 'SIGTERM')
    } catch {
      child.kill(force ? 'SIGKILL' : 'SIGTERM')
    }
  }
  const waitForExit = async (milliseconds: number): Promise<boolean> => {
    if (settled) return true
    await Promise.race([exited, delay(milliseconds)])
    return settled
  }

  let cleaning: Promise<void> | null = null
  const onExit = () => {
    terminate(true)
    rmSync(directory, { recursive: true, force: true })
  }
  const cleanup = () => {
    if (cleaning) return cleaning
    cleaning = (async () => {
      process.off('exit', onExit)
      terminate(false)
      if (!await waitForExit(5_000)) {
        terminate(true)
        await waitForExit(2_000)
      }
      await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    })()
    return cleaning
  }
  process.once('exit', onExit)

  try {
    const deadline = Date.now() + 60_000
    while (Date.now() < deadline) {
      if (settled) throw new Error(`The AI app exited before readiness (code ${exitCode ?? 'unknown'}): ${output.trim()}`)
      try {
        const response = await fetch(APP_ORIGIN, { signal: AbortSignal.timeout(750) })
        await response.body?.cancel()
        if (response.ok) return { cleanup }
      } catch {
        // The real helper and Vite listener are still starting.
      }
      await delay(200)
    }
    throw new Error(`The AI app did not become ready at ${APP_ORIGIN}: ${output.trim()}`)
  } catch (error) {
    await cleanup()
    throw new Error('The AI app lifecycle could not start.', { cause: error })
  }
}
