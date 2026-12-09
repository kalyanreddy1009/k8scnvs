import { parse } from 'yaml'
import { describe, expect, it } from 'vitest'
import { sourceMayContainSecret } from './secrets'

describe('M2 Secret persistence classification', () => {
  it.each([
    ['a direct Secret', 'apiVersion: v1\nkind: Secret\nmetadata:\n  name: credentials\nstringData:\n  password: private\n'],
    ['a Secret nested in a List', 'apiVersion: v1\nkind: List\nitems:\n  - apiVersion: v1\n    kind: Secret\n    metadata:\n      name: credentials\n    data:\n      token: private\n'],
    ['a Secret in a last-applied annotation', `apiVersion: v1
kind: ConfigMap
metadata:
  name: settings
  annotations:
    kubectl.kubernetes.io/last-applied-configuration: |
      {"apiVersion":"v1","kind":"Secret","metadata":{"name":"credentials"},"stringData":{"password":"private"}}
`],
    ['a Secret manifest in another annotation', `apiVersion: v1
kind: ConfigMap
metadata:
  name: settings
  annotations:
    example.com/template: |
      apiVersion: v1
      kind: List
      items:
        - apiVersion: v1
          kind: Secret
          metadata:
            name: credentials
`],
    ['unparseable content that may contain a Secret', 'apiVersion: v1\nkind: Secret\nmetadata: [broken\nstringData:\n  password: private\n'],
    ['an unparseable embedded Secret annotation', 'kind: ConfigMap\nmetadata:\n  annotations:\n    kubectl.kubernetes.io/last-applied-configuration: |\n      {"kind":"Secret", broken\n'],
    ['an anchored Secret with a syntax error', 'apiVersion: v1\nkind: &k Secret\nmetadata: [broken\ndata:\n  password: PRIVATE_SENTINEL\n'],
    ['a tagged Secret with a syntax error', 'apiVersion: v1\nkind: !!str Secret\nmetadata: [broken\ndata:\n  password: PRIVATE_SENTINEL\n'],
    ['a folded Secret with a syntax error', 'apiVersion: v1\nkind: >-\n  Secret\nmetadata: [broken\ndata:\n  password: PRIVATE_SENTINEL\n'],
    ['a multiline anchored Secret with a syntax error', 'apiVersion: v1\nkind: &k\n  Secret\nmetadata: [broken\ndata:\n  password: PRIVATE_SENTINEL\n'],
    ['a multiline tagged Secret with a syntax error', 'apiVersion: v1\nkind: !!str\n  Secret\nmetadata: [broken\ndata:\n  password: PRIVATE_SENTINEL\n'],
  ])('blocks persistence for %s', (_name, source) => {
    expect(sourceMayContainSecret(source)).toBe(true)
  })

  it('blocks persistence for a Secret kind written with YAML Unicode escapes', () => {
    const source = String.raw`apiVersion: v1
kind: "Sec\u0072et"
metadata:
  name: dummy
data:
  token: UFJJVkFURQ==
`
    expect(parse(source).kind).toBe('Secret')
    expect(sourceMayContainSecret(source)).toBe(true)
  })

  it('blocks persistence for a Secret kind split by a YAML line continuation', () => {
    const source = String.raw`apiVersion: v1
kind: "Sec\
 ret"
metadata:
  name: dummy
`
    expect(parse(source).kind).toBe('Secret')
    expect(sourceMayContainSecret(source)).toBe(true)
  })

  it('blocks persistence for a Secret with an explicit commented YAML key', () => {
    const source = `apiVersion: v1
? kind # comment
: Secret
metadata:
  name: dummy
`
    expect(parse(source).kind).toBe('Secret')
    expect(sourceMayContainSecret(source)).toBe(true)
  })

  it('does not block ordinary invalid YAML or unrelated custom resources', () => {
    expect(sourceMayContainSecret('apiVersion: v1\nkind: Pod\nmetadata: [broken\n')).toBe(false)
    expect(sourceMayContainSecret('apiVersion: example.com/v1\nkind: Credential\nmetadata:\n  name: example\n')).toBe(false)
  })

  it('handles repeated kind prefixes without regex backtracking', () => {
    const source = `metadata: [broken\nnote: |\n  ${'kind: '.repeat(50000)}x`
    expect(sourceMayContainSecret(source)).toBe(false)
  })
})
