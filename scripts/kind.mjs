// SPDX-License-Identifier: AGPL-3.0-only
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'

const clusterName = 'k8scnvs-kind'
const nodeImage = 'kindest/node:v1.37.0@sha256:a1ed56cfb0e7b93589bdf97c8cd566405a265939e3620fc4f5de89adff580ae5'
const signalNumbers = { SIGINT: 2, SIGTERM: 15 }
let activeChild
let interruptedBy
let cleaningUp = false
let clusterCreationStarted = false
let exitCode = 0

for (const signal of Object.keys(signalNumbers)) {
  process.on(signal, () => {
    interruptedBy ??= signal
    if (!cleaningUp && activeChild) activeChild.kill()
  })
}

function run(command, args, options = {}) {
  return new Promise((resolveRun) => {
    const child = spawn(command, args, {
      ...options,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    activeChild = child
    let stdout = ''
    let spawnFailed = false
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      stdout += chunk
    })
    child.stderr.resume()
    child.once('error', () => {
      spawnFailed = true
    })
    child.once('close', (status) => {
      if (activeChild === child) activeChild = undefined
      resolveRun({ status: spawnFailed ? null : status, stdout })
    })
  })
}

function failureStatus(result) {
  return Number.isInteger(result.status) && result.status > 0 ? result.status : 1
}

function requireSuccess(stage, result) {
  if (interruptedBy) throw { interrupted: true }
  if (result.status !== 0) throw { stage, status: failureStatus(result) }
}

try {
  requireSuccess('docker info', await run('docker', ['info']))
  const existing = await run('kind', ['get', 'clusters'])
  requireSuccess('kind get clusters', existing)
  if (existing.stdout.trim() !== '') {
    throw { stage: 'pre-existing kind clusters (dedicated environment required)', status: 1 }
  }
  clusterCreationStarted = true
  requireSuccess('kind create cluster', await run('kind', [
    'create', 'cluster', '--name', clusterName, '--image', nodeImage, '--wait', '3m',
  ]))
  const check = await run('go', ['run', './cmd/kind-check'], { cwd: resolve('helper') })
  for (const line of check.stdout.split(/\r?\n/)) {
    if (line.startsWith('PASS ')) console.log(line)
  }
  requireSuccess('kind-check', check)
} catch (failure) {
  if (failure.interrupted) {
    console.error('FAIL kind lifecycle interrupted; deleting the cluster.')
  } else {
    exitCode = failure.status
    console.error(`FAIL ${failure.stage} (exit ${exitCode}).`)
  }
} finally {
  cleaningUp = true
  if (clusterCreationStarted) {
    const deletion = await run('kind', ['delete', 'cluster', '--name', clusterName])
    if (deletion.status !== 0) {
      if (exitCode === 0) exitCode = failureStatus(deletion)
      console.error('FAIL cleanup: kind delete cluster failed.')
    }

    const clusters = await run('kind', ['get', 'clusters'])
    if (clusters.status !== 0) {
      if (exitCode === 0) exitCode = failureStatus(clusters)
      console.error('FAIL cleanup: could not verify kind cluster deletion.')
    } else if (clusters.stdout.trim() !== '') {
      if (exitCode === 0) exitCode = 1
      console.error('FAIL cleanup: kind clusters remain after deletion.')
    } else {
      console.log('No kind clusters found.')
    }
  }

  if (interruptedBy) exitCode = 128 + signalNumbers[interruptedBy]
}

process.exitCode = exitCode
