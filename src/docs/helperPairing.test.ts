// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createHelperPairingMiddleware } from '../../vite.helper'

const origin = 'http://127.0.0.1:5173'
const token = 'test-only-pairing-token-0123456789abcdef0123456789abcdef'
const directories: string[] = []

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'k8scnvs-pairing-test-'))
  directories.push(directory)
  const sessionFile = join(directory, 'session.json')
  await writeFile(sessionFile, JSON.stringify({ origin, url: 'http://127.0.0.1:43123', sessionToken: token }))
  return { sessionFile, middleware: createHelperPairingMiddleware(sessionFile, origin) }
}

function request(middleware: ReturnType<typeof createHelperPairingMiddleware>, headers: Record<string, string> = {}, method = 'GET') {
  const response = { status: 0, headers: {} as Record<string, string>, body: '' }
  middleware(
    { method, headers: { host: '127.0.0.1:5173', 'sec-fetch-site': 'same-origin', ...headers } },
    {
      writeHead(status: number, headers: Record<string, string>) {
        response.status = status
        response.headers = headers
      },
      end(body = '') { response.body = body },
    },
  )
  return response
}

describe('development helper pairing', () => {
  it('returns pairing only to the exact same-origin app host and fetch context', async () => {
    const { middleware } = await fixture()
    const accepted = request(middleware)
    expect(accepted.status).toBe(200)
    expect(accepted.headers['Cache-Control']).toBe('no-store')
    expect(JSON.parse(accepted.body).sessionToken).toBe(token)

    for (const rejected of [
      request(middleware, { host: 'attacker.invalid' }),
      request(middleware, { 'sec-fetch-site': 'cross-site' }),
      request(middleware, {}, 'POST'),
    ]) {
      expect(rejected.status).toBe(403)
      expect(rejected.body).not.toContain(token)
    }
  })

  it('requires one trusted OS principal per network namespace in the deployment contract', async () => {
    for (const file of ['docs/ARCHITECTURE.md', 'docs/SECURITY_REVIEW.md', 'docs/CONTAINER.md', 'docs/DEPLOYMENT.md', 'README.md']) {
      const content = (await readFile(file, 'utf8')).toLowerCase().replaceAll('*', '')
      expect(content).toContain('one trusted os principal per network namespace')
      expect(content).toContain('must not run on shared multi-user hosts')
    }
  })

  it('fails closed without exposing a session-file read error', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'k8scnvs-pairing-test-'))
    directories.push(directory)
    const missing = join(directory, 'missing.json')
    const response = request(createHelperPairingMiddleware(missing, origin))
    expect(response.status).toBe(503)
    expect(response.body).not.toContain(missing)
    expect(response.body).not.toContain(token)
    await expect(readFile(missing)).rejects.toThrow()
  })
})
