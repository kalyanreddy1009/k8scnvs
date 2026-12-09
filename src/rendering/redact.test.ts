// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { redactRenderedDocuments } from './redact'

const secret = 'rendered-secret-canary-never-display'

describe('rendered document redaction', () => {
  it('redacts direct and List-nested Secrets before source preview or storage', () => {
    const result = redactRenderedDocuments([{
      fileName: 'rendered/secrets.yaml',
      source: `apiVersion: v1
kind: List
items:
  - apiVersion: v1
    kind: Secret
    metadata:
      name: credentials
    stringData:
      password: ${secret}
  - apiVersion: v1
    kind: ConfigMap
    metadata:
      name: settings
    data:
      image: nginx:1.27
`,
    }])

    expect(result[0]!.source).not.toContain(secret)
    expect(result[0]!.source).toContain('••••••')
    expect(result[0]!.source).toContain('image: nginx:1.27')
  })

  it('redacts malformed embedded Secret annotations instead of retaining their source', () => {
    const result = redactRenderedDocuments([{
      fileName: 'rendered/configmap.yaml',
      source: `apiVersion: v1
kind: ConfigMap
metadata:
  name: demo
  annotations:
    example.com/embedded: |
      apiVersion: v1
      kind: Secret
      metadata: [broken
      stringData:
        password: ${secret}
data:
  mode: safe
`,
    }])

    expect(result[0]!.source).not.toContain(secret)
    expect(result[0]!.source).toContain('example.com/embedded: ••••••')
    expect(result[0]!.source).toContain('mode: safe')
  })

  it('fails closed without echoing malformed rendered source', () => {
    expect(() => redactRenderedDocuments([{
      fileName: 'rendered/invalid.yaml',
      source: `apiVersion: v1\nkind: Secret\nmetadata: [${secret}`,
    }])).toThrowError(expect.objectContaining({
      code: 'HELPER_INVALID_RESPONSE',
      message: 'The local rendering helper returned invalid Kubernetes YAML.',
    }))
    try {
      redactRenderedDocuments([{ fileName: 'rendered/invalid.yaml', source: `kind: Secret\nmetadata: [${secret}` }])
    } catch (error) {
      expect(error instanceof Error && error.message).not.toContain(secret)
    }
  })
})
