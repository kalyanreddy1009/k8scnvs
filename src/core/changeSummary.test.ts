// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { analyzeManifest } from './index'
import { summarizeConfigurationChange } from './changeSummary'

const secret = 'change-summary-secret'

function source(replicas = 2, selector = 'web') {
  return `apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  replicas: ${replicas}
  selector:
    matchLabels:
      app: web
  template:
    metadata:
      labels:
        app: web
    spec:
      containers:
        - name: app
          image: nginx:1.27
---
apiVersion: v1
kind: Service
metadata:
  name: web
spec:
  selector:
    app: ${selector}
  ports:
    - port: 80
`
}

describe('configuration change summaries', () => {
  it('reports initial real graph counts', () => {
    const result = summarizeConfigurationChange(undefined, analyzeManifest(source(3)))
    expect(result.headline).toContain('6 graph nodes')
    expect(result.headline).toContain('7 relationships')
    expect(result.addedNodeIds).toHaveLength(6)
    expect(result.addedEdgeIds).toHaveLength(7)
    expect(result.modifiedNodeIds).toEqual([])
  })

  it('derives scaling, expected Pod/container, and selector changes from the real diff', () => {
    const before = analyzeManifest(source(2))
    const after = analyzeManifest(source(5))
    const result = summarizeConfigurationChange(before, after)
    expect(result.headline).toContain('2 to 5')
    expect(result.details.join(' ')).toContain('3 expected Pods')
    expect(result.details.join(' ')).toContain('3 container instances')
    expect(result.addedNodeIds).toHaveLength(3)
    expect(result.addedEdgeIds).toHaveLength(6)
    expect(JSON.stringify(result)).not.toContain(secret)
  })

  it('identifies removed and restored selector relationships', () => {
    const before = analyzeManifest(source())
    const broken = summarizeConfigurationChange(before, analyzeManifest(source(2, 'missing')))
    expect(broken.removedEdgeIds).toHaveLength(2)
    expect(broken.headline).toContain('2 relationships removed')
    expect(broken.details.join(' ')).toContain('Service')
    const repaired = summarizeConfigurationChange(analyzeManifest(source(2, 'missing')), analyzeManifest(source()))
    expect(repaired.addedEdgeIds).toHaveLength(2)
    expect(repaired.headline).toContain('2 relationships added')
  })

  it('distinguishes no semantic change and validation changes', () => {
    const before = analyzeManifest(source())
    const same = summarizeConfigurationChange(before, analyzeManifest(source()))
    expect(same.headline).toContain('No graph semantics changed')
    expect(same.modifiedNodeIds).toEqual([])
    const invalid = summarizeConfigurationChange(before, analyzeManifest('kind: Pod\nmetadata: [broken'))
    expect(invalid.headline).toContain('validation')
    expect(invalid.details.join(' ')).toContain('error')
  })

  it('reports field-level image and Secret changes without either value', () => {
    const before = analyzeManifest(`${source()}---\napiVersion: v1\nkind: Secret\nmetadata:\n  name: credentials\nstringData:\n  token: ${secret}\n`)
    const afterSecret = 'change-summary-secret-replacement'
    const after = analyzeManifest(`${source().replace('nginx:1.27', 'nginx:1.28')}---\napiVersion: v1\nkind: Secret\nmetadata:\n  name: credentials\nstringData:\n  token: ${afterSecret}\n`)
    const result = summarizeConfigurationChange(before, after)
    expect(result.details.join(' ')).toContain('containers[0].image')
    expect(result.details.join(' ')).toContain('stringData.token')
    expect(result.modifiedNodeIds).toContain('apps/Deployment/default/web')
    expect(result.modifiedNodeIds).toContain('/Secret/default/credentials')
    expect(JSON.stringify(result)).not.toContain(secret)
    expect(JSON.stringify(result)).not.toContain(afterSecret)
  })

  it('handles added/removed resources and never reads Secret values or mutates analyses', () => {
    const before = analyzeManifest(source())
    const next = analyzeManifest(`${source()}---\napiVersion: v1\nkind: Secret\nmetadata:\n  name: credentials\nstringData:\n  token: ${secret}\n`)
    const beforeText = JSON.stringify(before)
    const nextText = JSON.stringify(next)
    const result = summarizeConfigurationChange(before, next)
    expect(result.addedNodeIds.some((id) => id.includes('Secret'))).toBe(true)
    expect(JSON.stringify(result)).not.toContain(secret)
    expect(JSON.stringify(before)).toBe(beforeText)
    expect(JSON.stringify(next)).toBe(nextText)
  })
})
