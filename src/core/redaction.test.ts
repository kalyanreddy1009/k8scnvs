// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { redactResource } from './redaction'

describe('redactResource ConfigMap data', () => {
  const secretText = 'apiVersion: v1\nkind: Secret\nmetadata:\n  name: credentials\nstringData:\n  password: fake\n'
  const deploymentText = 'apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: web\nspec:\n  template:\n    spec:\n      volumes:\n        - name: creds\n          secret:\n            secretName: credentials\n'
  const configMap = () => ({
    apiVersion: 'v1',
    kind: 'ConfigMap',
    metadata: { name: 'bundle' },
    data: { credentials: secretText, workload: deploymentText, greeting: 'hello' },
  })

  it('hides only the data entry that holds a Secret manifest', () => {
    const redacted = redactResource(configMap())
    expect(redacted.data).toEqual({ credentials: '••••••', workload: deploymentText, greeting: 'hello' })
  })

  it.each([
    ['a ConfigMapList', `kind: ConfigMapList\nitems:\n  - kind: ConfigMap\n    data:\n      a: |\n        kind: Secret\n        stringData: { p: fake }\n`],
    ['a List in a List', 'kind: List\nitems: [{ kind: List, items: [{ kind: Secret, stringData: { p: fake } }] }]\n'],
    ['a merge key', 'x: &x { kind: Secret }\n<<: *x\nstringData: { p: fake }\n'],
    ['a sequence', '- kind: Secret\n  stringData: { p: fake }\n'],
    ['JSON', '{"kind":"Secret","stringData":{"p":"fake"}}'],
    ['text that cannot be parsed', '{{ if .on }}\nkind: Secret\nstringData: { p: fake }\n'],
  ])('hides a Secret written as %s', (_form, text) => {
    const redacted = redactResource({ apiVersion: 'v1', kind: 'List', items: [{ ...configMap(), data: { text } }] })
    expect(JSON.stringify(redacted)).not.toContain('fake')
  })

  it('does not change the input object', () => {
    const raw = configMap()
    const before = structuredClone(raw)
    redactResource(raw)
    expect(raw).toEqual(before)
  })
})
