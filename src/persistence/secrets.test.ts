// SPDX-License-Identifier: AGPL-3.0-only
import { parse, parseAllDocuments } from 'yaml'
import { describe, expect, it, vi } from 'vitest'
import { parseYamlDocuments } from '../core/yamlDocuments'
import { sourceMayContainSecret } from './secrets'

vi.mock('../core/yamlDocuments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../core/yamlDocuments')>()
  return { ...actual, parseYamlDocuments: vi.fn(actual.parseYamlDocuments) }
})

describe('Secret persistence classification', () => {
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

  describe('fail closed when the document cannot be fully analysed', () => {
    const escapedSecret = String.raw`apiVersion: v1
kind: "Secret"
metadata:
  name: dummy
data:
  token: UFJJVkFURQ==
`

    it('still detects a valid Secret whose kind uses a YAML escape', () => {
      expect(parse(escapedSecret).kind).toBe('Secret')
      expect(sourceMayContainSecret(escapedSecret)).toBe(true)
    })

    it('blocks an escaped-kind Secret followed by an invalid line', () => {
      expect(sourceMayContainSecret(`${escapedSecret}foo: bar: baz\n`)).toBe(true)
    })

    it('blocks an escaped-kind Secret when more than 100 aliases make toJS throw', () => {
      const aliases = ['base: &a0 {k: v}']
      for (let index = 1; index <= 120; index += 1) aliases.push(`a${index}: *a0`)
      const source = `${escapedSecret}${aliases.join('\n')}\n`
      const [document] = parseAllDocuments(source, { version: '1.2' })
      expect(() => document.toJS({ maxAliasCount: 100 })).toThrow()
      expect(sourceMayContainSecret(source)).toBe(true)
    })

    it('does not block invalid YAML that has no backslash and no Secret hint', () => {
      expect(sourceMayContainSecret('apiVersion: v1\nkind: Pod\nfoo: bar: baz\n')).toBe(false)
    })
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

describe('large source Secret classification', () => {
  const configMap = (index: number) => `# Secret rotation notes ${index}\napiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: settings-${index}\ndata:\n  key: value-${index}\n`
  const manyConfigMaps = (count: number) => Array.from({ length: count }, (_value, index) => configMap(index)).join('---\n')
  const secretDocument = 'apiVersion: v1\nkind: Secret\nmetadata:\n  name: credentials\nstringData:\n  password: private\n'

  it('returns false for many ConfigMaps that only mention Secret in a comment', () => {
    const source = manyConfigMaps(1000)
    expect(source.length).toBeGreaterThan(64 * 1024)
    expect(sourceMayContainSecret(source)).toBe(false)
  })

  it('returns true when one real Secret document ends a large source', () => {
    expect(sourceMayContainSecret(`${manyConfigMaps(1000)}---\n${secretDocument}`)).toBe(true)
  })

  it('returns true for a quoted unicode-escaped Secret kind in a large source', () => {
    const escaped = 'apiVersion: v1\nkind: "\\u0053ecret"\nmetadata:\n  name: credentials\n'
    expect(sourceMayContainSecret(`${manyConfigMaps(1000)}---\n${escaped}`)).toBe(true)
  })

  it('returns true with a %YAML directive before a large source containing a Secret', () => {
    expect(sourceMayContainSecret(`%YAML 1.2\n---\n${manyConfigMaps(1000)}---\n${secretDocument}`)).toBe(true)
  })

  it('answers correctly after one document gains or loses a Secret on a second call', () => {
    const before = `${manyConfigMaps(1000)}---\n${secretDocument}`
    expect(sourceMayContainSecret(before)).toBe(true)
    const removed = `${manyConfigMaps(1000)}---\n${configMap(5000)}`
    expect(sourceMayContainSecret(removed)).toBe(false)
    const added = `${manyConfigMaps(1000)}---\n${secretDocument}`
    expect(sourceMayContainSecret(added)).toBe(true)
  })

  it('does not cut a document in two at a line break that YAML ignores', () => {
    const hidden = 'apiVersion: v1\nkind:\n  # note \u2028--- more\n  "\\u0053ecret"\nmetadata:\n  name: credentials\n'
    expect(parse(hidden).kind).toBe('Secret')
    expect(sourceMayContainSecret(`${manyConfigMaps(1000)}---\n${hidden}`)).toBe(true)
  })

  it('reads a List of dashboards above 1 MiB instead of calling it a Secret', () => {
    const dashboard = JSON.stringify({ kind: 'text', pattern: '\\d+', filler: 'x'.repeat(1024 * 1024) })
    const source = `apiVersion: v1\nkind: ConfigMapList\nitems:\n  - apiVersion: v1\n    kind: ConfigMap\n    data:\n      a.json: |\n        ${dashboard}\n`
    expect(sourceMayContainSecret(source)).toBe(false)
  })

  it('fails closed for one document over 2 MiB with a Secret hint', () => {
    const padding = 'x'.repeat(2 * 1024 * 1024 + 16)
    const source = `# Secret\napiVersion: v1\nkind: ConfigMap\ndata:\n  blob: ${padding}\n`
    expect(sourceMayContainSecret(source)).toBe(true)
  })
})

describe('ConfigMap data holding Secret manifests', () => {
  const secretManifest = 'apiVersion: v1\nkind: Secret\nmetadata:\n  name: credentials\nstringData:\n  password: fake\n'
  const configMapWith = (name: string, value: string) =>
    `apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: ${name}\ndata:\n  entry: |\n${value.split('\n').map((line) => `    ${line}`).join('\n')}\n`

  it('blocks a ConfigMap whose data holds a Secret manifest as a block scalar', () => {
    expect(sourceMayContainSecret(configMapWith('wrapped', secretManifest))).toBe(true)
  })

  it('blocks a ConfigMap whose data holds two documents where only the second is a Secret', () => {
    const value = `apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: first\n---\n${secretManifest}`
    expect(sourceMayContainSecret(configMapWith('two-documents', value))).toBe(true)
  })

  it('allows a ConfigMap whose data holds a Deployment that uses secretName and a Secret comment', () => {
    const value = '# Secret\napiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: web\nspec:\n  template:\n    spec:\n      volumes:\n        - name: creds\n          secret:\n            secretName: credentials\n'
    expect(sourceMayContainSecret(configMapWith('workload', value))).toBe(false)
  })

  it('allows a ConfigMap whose data holds the plain text "The word Secret on its own"', () => {
    expect(sourceMayContainSecret(configMapWith('note', 'The word Secret on its own'))).toBe(false)
  })
})

describe('Secret classification parser reuse', () => {
  const parserCalls = () => vi.mocked(parseYamlDocuments).mock.calls.length

  it.each([
    ['YAML', 'apiVersion: v1\nkind: Secret\nmetadata:\n  name: login\n'],
    ['JSON', '{\n  "apiVersion": "v1",\n  "kind": "Secret",\n  "metadata": { "name": "login" }\n}\n'],
  ])('reads only the Secret document of a file that plainly holds one in %s', (_form, secret) => {
    const other = `apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: notes\ndata:\n  text: "Secret \\\\ ${'x'.repeat(4_000)}"\n`
    const source = [other, other, secret, other].join('---\n')
    vi.mocked(parseYamlDocuments).mockClear()
    expect(sourceMayContainSecret(source)).toBe(true)
    const read = vi.mocked(parseYamlDocuments).mock.calls.map(([text]) => text.length)
    expect(read).toHaveLength(1)
    expect(read[0]).toBeLessThan(200)
  })

  it('still finds a concealed Secret when a plain mention turns out to be text', () => {
    const note = 'apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: notes\ndata:\n  text: "write kind: Secret here"\n'
    const concealed = 'apiVersion: v1\nkind: "\\u0053ecret"\nmetadata:\n  name: login\n'
    expect(sourceMayContainSecret(`${note}---\n${concealed}`)).toBe(true)
    expect(sourceMayContainSecret(note)).toBe(false)
  })
  const namedConfigMaps = (prefix: string, count: number) =>
    Array.from({ length: count }, (_value, index) => `# Secret rotation notes\napiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: ${prefix}-${index}\ndata:\n  key: value-${index}\n`).join('---\n')

  it('does not parse again for two large sources checked alternately', () => {
    const first = namedConfigMaps('alternate-a', 1000)
    const second = namedConfigMaps('alternate-b', 1000)
    expect(first.length).toBeGreaterThan(64 * 1024)
    expect(sourceMayContainSecret(first)).toBe(false)
    expect(sourceMayContainSecret(second)).toBe(false)
    const after = parserCalls()
    expect(sourceMayContainSecret(first)).toBe(false)
    expect(sourceMayContainSecret(second)).toBe(false)
    expect(parserCalls()).toBe(after)
  })

  it('parses only the edited document of a large source', () => {
    const source = namedConfigMaps('edit', 1000)
    expect(sourceMayContainSecret(source)).toBe(false)
    const edited = source.replace('key: value-500\n', 'key: value-500-changed\n')
    const before = parserCalls()
    expect(sourceMayContainSecret(edited)).toBe(false)
    expect(parserCalls() - before).toBe(1)
  })

  it('answers correctly as a source changes from clean to Secret and back', () => {
    const clean = 'apiVersion: v1\nkind: ConfigMap\n# Secret rotation\nmetadata:\n  name: cycle\n'
    const withSecret = `${clean}---\napiVersion: v1\nkind: Secret\nmetadata:\n  name: credentials\nstringData:\n  password: fake\n`
    expect(sourceMayContainSecret(clean)).toBe(false)
    expect(sourceMayContainSecret(withSecret)).toBe(true)
    expect(sourceMayContainSecret(clean)).toBe(false)
  })
})
