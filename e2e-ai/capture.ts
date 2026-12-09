// SPDX-License-Identifier: AGPL-3.0-only
import { readFile } from 'node:fs/promises'

export async function readCapturedBodies(): Promise<string[]> {
  const capturePath = process.env.K8SCNVS_AI_E2E_CAPTURE
  if (!capturePath) throw new Error('The private AI capture path is unavailable.')
  const content = await readFile(capturePath, 'utf8')
  if (!content) return []
  return content.trimEnd().split('\n').map((line) => {
    const record: unknown = JSON.parse(line)
    if (typeof record !== 'object' || record === null || !('body' in record) || typeof record.body !== 'string') {
      throw new Error('The private AI capture contains an invalid record.')
    }
    return record.body
  })
}
