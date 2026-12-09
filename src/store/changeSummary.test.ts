// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { createWorkspaceStore } from './workspace'

const secret = 'store-change-summary-secret'

describe('workspace configuration change summaries', () => {
  it('stores a real diff after editor changes without Secret values', () => {
    const store = createWorkspaceStore(undefined, undefined, { persistence: false, schema: false, workers: false })
    store.getState().analyzeNow()
    store.getState().setSource(store.getState().source.replace('replicas: 3', 'replicas: 5'))
    store.getState().analyzeNow()
    const summary = store.getState().changeSummary

    expect(summary?.headline).toContain('3 to 5')
    expect(summary?.details.join(' ')).toContain('2 expected Pods')
    expect(summary?.details.join(' ')).toContain('4 container instances')

    store.getState().importSource('secret.yaml', `apiVersion: v1
kind: Secret
metadata:
  name: credentials
stringData:
  token: ${secret}
`)
    store.getState().analyzeNow()
    expect(JSON.stringify(store.getState().changeSummary)).not.toContain(secret)
  })
})
