// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { analyzeManifest, redactResource } from './index'
import { analyzeManifestSet } from './analysis'

const SECRET = 'sensitive-sentinel'
const REDACTED = '••••••'

function deployment(replicas: unknown = 1, selectorBlock?: string): string {
  const selector = selectorBlock ?? `    matchLabels:
      app: a`
  return `apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
  namespace: shop
spec:
  replicas: ${String(replicas)}
  selector:
${selector}
  template:
    metadata:
      labels:
        app: a
        tier: web
    spec:
      containers:
        - name: web
          image: example/web:v1
          ports:
            - name: http
              containerPort: 8080
`
}

function pod(labels = 'app: a'): string {
  return `apiVersion: v1
kind: Pod
metadata:
  name: web
  namespace: shop
  labels:
    ${labels}
spec:
  containers:
    - name: web
      image: example/web:v1
      ports:
        - name: http
          containerPort: 8080
`
}

function service(selector = 'app: a', targetPort: unknown = 'http'): string {
  return `apiVersion: v1
kind: Service
metadata:
  name: web
  namespace: shop
spec:
  selector:
    ${selector}
  ports:
    - port: 80
      targetPort: ${String(targetPort)}
`
}

function documents(...values: string[]): string {
  return values.join('\n---\n')
}

describe('Secret redaction outside source editing and download', () => {
  it('redacts last-applied and other manifest-bearing annotations recursively', () => {
    const raw = {
      apiVersion: 'v1',
      kind: 'ConfigMap',
      metadata: {
        name: 'settings',
        annotations: {
          'kubectl.kubernetes.io/last-applied-configuration': `{"apiVersion":"v1","kind":"Secret","data":{"password":"${SECRET}"}}`,
          'example.com/embedded-manifest': `apiVersion: v1\nkind: Secret\ndata:\n  password: ${SECRET}`,
        },
      },
    }

    const redacted = redactResource(raw)
    expect(JSON.stringify(redacted)).not.toContain(SECRET)
    expect(JSON.stringify(redacted)).toContain(REDACTED)
    expect(raw.metadata.annotations['kubectl.kubernetes.io/last-applied-configuration']).toContain(SECRET)
  })

  it('redacts Secrets nested in List kinds and never serializes them into graph raw data', () => {
    const result = analyzeManifest(`apiVersion: v1
kind: List
metadata: {}
items:
  - apiVersion: v1
    kind: Secret
    metadata:
      name: credentials
      namespace: shop
    data:
      password: ${SECRET}
`)

    expect(result.resources.map((resource) => resource.kind)).toEqual(['Secret'])
    expect(result.resources[0]?.source).toMatchObject({ document: 0, item: 0 })
    expect(JSON.stringify(result.graph)).not.toContain(SECRET)
    expect(JSON.stringify(result.graph)).toContain(REDACTED)
  })

  it('does not expose Secret content in parser error text', () => {
    const result = analyzeManifest(`apiVersion: v1
kind: Secret
metadata:
  name: credentials
data:
  password: *${SECRET}
`)

    expect(result.valid).toBe(false)
    expect(result.diagnostics.length).toBeGreaterThan(0)
    expect(result.diagnostics.map((diagnostic) => diagnostic.message).join('\n')).not.toContain(SECRET)
  })

  it('redacts parser errors for quoted Secret kinds', () => {
    const result = analyzeManifest(`apiVersion: v1
"kind": "Secret"
metadata:
  name: credentials
data:
  password: *${SECRET}
`)

    expect(result.valid).toBe(false)
    expect(result.diagnostics.length).toBeGreaterThan(0)
    expect(result.diagnostics.map((diagnostic) => diagnostic.message).join('\n')).not.toContain(SECRET)
  })

  it('redacts parser errors for folded Secret kinds', () => {
    const result = analyzeManifest(`apiVersion: v1
kind: >-
  Secret
metadata:
  name: credentials
data:
  password: *${SECRET}
`)

    expect(result.valid).toBe(false)
    expect(result.diagnostics.length).toBeGreaterThan(0)
    expect(result.diagnostics.map((diagnostic) => diagnostic.message).join('\n')).not.toContain(SECRET)
  })
})

describe('string label and selector values', () => {
  it('rejects non-string Service selector values instead of matching a different Pod', () => {
    const result = analyzeManifest(documents(pod('app: a\n    version: "2"'), service('app: a\n    version: 1')))

    expect(result.valid).toBe(false)
    expect(result.graph.edges.filter((edge) => edge.type === 'selector')).toEqual([])
    expect(result.diagnostics.some((diagnostic) =>
      diagnostic.severity === 'error' &&
      diagnostic.line !== undefined &&
      diagnostic.message.includes('spec.selector.version'),
    )).toBe(true)
  })

  it('rejects non-string workload matchLabels values', () => {
    const result = analyzeManifest(deployment(1, `    matchLabels:
      app: a
      version: 1`))

    expect(result.valid).toBe(false)
    expect(result.diagnostics.some((diagnostic) => diagnostic.message.includes('matchLabels.version'))).toBe(true)
  })
})

describe('workload selectors', () => {
  it('requires a selector and requires it to match the workload template labels', () => {
    const missing = analyzeManifest(`apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  template:
    metadata:
      labels:
        app: a
    spec:
      containers: []
`)
    const mismatch = analyzeManifest(deployment(1, `    matchLabels:
      app: different`))

    expect(missing.valid).toBe(false)
    expect(missing.diagnostics.some((diagnostic) => diagnostic.message.includes('selector'))).toBe(true)
    expect(mismatch.valid).toBe(false)
    expect(mismatch.diagnostics.some((diagnostic) => diagnostic.message.includes('does not match'))).toBe(true)
  })

  it.each([
    ['In', `    matchExpressions:
      - key: app
        operator: In
        values: [a, b]`],
    ['NotIn', `    matchExpressions:
      - key: missing
        operator: NotIn
        values: [a]`],
    ['Exists', `    matchExpressions:
      - key: app
        operator: Exists`],
    ['DoesNotExist', `    matchExpressions:
      - key: missing
        operator: DoesNotExist`],
  ])('accepts valid %s expressions', (_operator, selector) => {
    const result = analyzeManifest(deployment(1, selector))
    expect(result.valid).toBe(true)
    expect(result.graph.nodes.filter((node) => node.kind === 'Pod')).toHaveLength(1)
  })

  it.each([
    ['In', `    matchExpressions:
      - key: app
        operator: In
        values: [different]`],
    ['NotIn', `    matchExpressions:
      - key: app
        operator: NotIn
        values: [a]`],
    ['Exists', `    matchExpressions:
      - key: missing
        operator: Exists`],
    ['DoesNotExist', `    matchExpressions:
      - key: app
        operator: DoesNotExist`],
  ])('rejects %s when the template does not satisfy it', (_operator, selector) => {
    const result = analyzeManifest(deployment(1, selector))
    expect(result.valid).toBe(false)
    expect(result.diagnostics.some((diagnostic) => diagnostic.message.includes('does not match'))).toBe(true)
  })

  it('rejects an invalid operator and invalid expression values', () => {
    const invalidOperator = analyzeManifest(deployment(1, `    matchExpressions:
      - key: app
        operator: Approximately
        values: [a]`))
    const emptyValues = analyzeManifest(deployment(1, `    matchExpressions:
      - key: app
        operator: In
        values: []`))
    const forbiddenValues = analyzeManifest(deployment(1, `    matchExpressions:
      - key: app
        operator: Exists
        values: [a]`))

    for (const result of [invalidOperator, emptyValues, forbiddenValues]) {
      expect(result.valid).toBe(false)
      expect(result.diagnostics.some((diagnostic) => diagnostic.severity === 'error')).toBe(true)
    }
  })
})

describe('selectorless and scaled-to-zero Services', () => {
  it('explains selectorless Services without a no-match warning', () => {
    const result = analyzeManifest(`apiVersion: v1
kind: Service
metadata:
  name: external-backend
spec:
  ports:
    - port: 80
`)

    expect(result.diagnostics.some((diagnostic) => diagnostic.message.includes('matched no'))).toBe(false)
    expect(result.diagnostics.some((diagnostic) =>
      diagnostic.severity === 'info' && diagnostic.message.includes('EndpointSlice'),
    )).toBe(true)
  })

  it('explains ExternalName DNS behavior without a no-match warning', () => {
    const result = analyzeManifest(`apiVersion: v1
kind: Service
metadata:
  name: database
spec:
  type: ExternalName
  externalName: db.example.com
`)

    expect(result.diagnostics.some((diagnostic) => diagnostic.message.includes('matched no'))).toBe(false)
    expect(result.diagnostics.some((diagnostic) => diagnostic.message.includes('CNAME'))).toBe(true)
  })

  it('distinguishes a matching workload scaled to zero from a wrong selector', () => {
    const scaled = analyzeManifest(documents(deployment(0), service()))
    const wrong = analyzeManifest(documents(deployment(1), service('app: wrong')))

    expect(scaled.diagnostics.some((diagnostic) => diagnostic.message.includes('scaled to 0'))).toBe(true)
    expect(scaled.diagnostics.some((diagnostic) => diagnostic.message.includes('selector'))).toBe(true)
    expect(wrong.diagnostics.some((diagnostic) => diagnostic.message.includes('matched no'))).toBe(true)
    expect(wrong.diagnostics.some((diagnostic) => diagnostic.message.includes('scaled to 0'))).toBe(false)
  })
})

describe('API group and kind matching', () => {
  it('does not treat a Knative Service as a core v1 Service', () => {
    const result = analyzeManifest(`apiVersion: serving.knative.dev/v1
kind: Service
metadata:
  name: knative
spec:
  selector:
    app: absent
`)

    expect(result.valid).toBe(true)
    expect(result.graph.nodes[0]?.kind).toBe('Service')
    expect(result.graph.edges.filter((edge) => edge.type === 'selector')).toEqual([])
    expect(result.diagnostics.some((diagnostic) => diagnostic.message.includes('matched no'))).toBe(false)
  })
})

describe('Lists, null replicas, and generateName', () => {
  it('expands List items with item source locations', () => {
    const result = analyzeManifest(`apiVersion: v1
kind: List
metadata: {}
items:
  - apiVersion: v1
    kind: ConfigMap
    metadata:
      name: first
  - apiVersion: v1
    kind: ConfigMap
    metadata:
      name: second
`)

    expect(result.resources.map((resource) => resource.name)).toEqual(['first', 'second'])
    expect(result.resources.map((resource) => resource.source.item)).toEqual([0, 1])
    expect(result.resources.every((resource) => resource.source.line > 1)).toBe(true)
  })

  it('treats replicas null as the default', () => {
    const result = analyzeManifest(deployment(null))
    expect(result.valid).toBe(true)
    expect(result.graph.nodes.find((node) => node.kind === 'Deployment')?.replicas).toBe(1)
  })

  it('accepts generateName with an explicitly synthetic placeholder identity', () => {
    const result = analyzeManifest(`apiVersion: v1
kind: ConfigMap
metadata:
  generateName: settings-
`)

    expect(result.valid).toBe(true)
    expect(result.resources[0]?.name).toContain('settings-')
    expect(result.resources[0]?.name).toContain('placeholder')
    expect(result.graph.nodes[0]?.nameIsPlaceholder).toBe(true)
    expect(result.graph.nodes[0]?.name).not.toBe('settings-')
  })
})

describe('YAML merge keys and YAML 1.1 interoperability', () => {
  it('supports merge keys when deriving selector relationships', () => {
    const result = analyzeManifest(`apiVersion: v1
kind: Pod
metadata:
  name: web
  labels: &labels
    app: a
spec:
  containers: []
---
apiVersion: v1
kind: Service
metadata:
  name: web
spec:
  defaults: &labels
    app: a
  selector:
    <<: *labels
  ports:
    - port: 80
`)

    expect(result.valid).toBe(true)
    expect(result.graph.edges.filter((edge) => edge.type === 'selector')).toHaveLength(1)
  })

  it('warns for unquoted yes/on but not quoted equivalents', () => {
    const risky = analyzeManifest(`apiVersion: v1
kind: Pod
metadata:
  name: risky
  labels:
    enabled: yes
    switch: on
spec:
  containers: []
`)
    const quoted = analyzeManifest(`apiVersion: v1
kind: Pod
metadata:
  name: quoted
  labels:
    enabled: "yes"
    switch: "on"
spec:
  containers: []
`)

    expect(risky.diagnostics.filter((diagnostic) => diagnostic.message.includes('YAML 1.1')).length).toBe(2)
    expect(quoted.diagnostics.filter((diagnostic) => diagnostic.message.includes('YAML 1.1'))).toEqual([])
  })
})

describe('API-group keyed scope', () => {
  it.each([
    ['networking.k8s.io/v1', 'IngressClass'],
    ['gateway.networking.k8s.io/v1', 'GatewayClass'],
    ['storage.k8s.io/v1', 'VolumeAttachment'],
    ['storage.k8s.io/v1', 'CSIDriver'],
    ['storage.k8s.io/v1', 'CSINode'],
    ['apiregistration.k8s.io/v1', 'APIService'],
    ['admissionregistration.k8s.io/v1', 'MutatingWebhookConfiguration'],
    ['admissionregistration.k8s.io/v1', 'ValidatingWebhookConfiguration'],
  ])('marks %s %s cluster scoped', (apiVersion, kind) => {
    const result = analyzeManifest(`apiVersion: ${apiVersion}
kind: ${kind}
metadata:
  name: example
`)
    expect(result.resources[0]?.scope).toBe('cluster')
    expect(result.resources[0]?.namespace).toBe('')
  })

  it('does not borrow scope across API groups or guess custom-resource scope', () => {
    const sameKindOtherGroup = analyzeManifest(`apiVersion: example.com/v1
kind: Node
metadata:
  name: custom
`)
    const custom = analyzeManifest(`apiVersion: example.com/v1
kind: Widget
metadata:
  name: custom
`)

    expect(sameKindOtherGroup.resources[0]?.scope).toBe('unknown')
    expect(custom.resources[0]?.scope).toBe('unknown')
    expect(custom.resources[0]?.namespace).not.toBe('default')
  })
})

describe('Service targetPort validation', () => {
  it('warns rather than errors for a numeric targetPort/containerPort mismatch', () => {
    const result = analyzeManifest(documents(pod(), service('app: a', 80)))
    expect(result.valid).toBe(true)
    expect(result.diagnostics.some((diagnostic) =>
      diagnostic.severity === 'warning' && diagnostic.message.includes('informational'),
    )).toBe(true)
  })

  it('errors for an invalid numeric targetPort', () => {
    const result = analyzeManifest(documents(pod(), service('app: a', 70000)))
    expect(result.valid).toBe(false)
    expect(result.diagnostics.some((diagnostic) => diagnostic.message.includes('targetPort'))).toBe(true)
  })

  it('gives an explicit stronger warning for an unresolved named targetPort', () => {
    const result = analyzeManifest(documents(pod(), service('app: a', 'missing')))
    expect(result.valid).toBe(true)
    expect(result.diagnostics.some((diagnostic) =>
      diagnostic.severity === 'warning' && diagnostic.message.toLowerCase().includes('unresolved named targetport'),
    )).toBe(true)
  })

  it('accepts a valid named targetPort', () => {
    const result = analyzeManifest(documents(pod(), service('app: a', 'http')))
    expect(result.valid).toBe(true)
    expect(result.diagnostics.filter((diagnostic) => diagnostic.message.includes('targetPort'))).toEqual([])
  })
})

describe('per-document isolation and stale state', () => {
  it('keeps good documents current and preserves the invalid document previous version as stale', () => {
    const previous = analyzeManifest(documents(deployment(2), service()), 'app.yaml')
    const result = analyzeManifest(documents(deployment(3), service('app: a\n    version: 1')), 'app.yaml', previous)

    expect(result.valid).toBe(false)
    expect(result.graph.nodes.find((node) => node.kind === 'Deployment')?.replicas).toBe(3)
    expect(result.graph.nodes.find((node) => node.kind === 'Service')?.stale).toBe(true)
    expect(result.graph.edges.filter((edge) => edge.type === 'selector').every((edge) => edge.stale)).toBe(true)
    expect(result.documents[0]).toMatchObject({ valid: true, stale: false })
    expect(result.documents[1]).toMatchObject({ valid: false, stale: true })
  })

  it('updates good documents without reviving stale content and omits new invalid documents without history', () => {
    const previous = analyzeManifest(documents(deployment(2), service()), 'app.yaml')
    const stale = analyzeManifest(documents(deployment(3), service('app: a\n    version: 1')), 'app.yaml', previous)
    const next = analyzeManifest(documents(deployment(4), service('app: a\n    version: 1')), 'app.yaml', stale)
    const withoutHistory = analyzeManifest(documents(deployment(4), service('app: a\n    version: 1')), 'app.yaml')

    expect(next.graph.nodes.find((node) => node.kind === 'Deployment')?.replicas).toBe(4)
    expect(next.graph.nodes.find((node) => node.kind === 'Service')?.stale).toBe(true)
    expect(withoutHistory.graph.nodes.some((node) => node.kind === 'Deployment')).toBe(true)
    expect(withoutHistory.graph.nodes.some((node) => node.kind === 'Service')).toBe(false)
    expect(withoutHistory.documents[1]).toMatchObject({ valid: false, stale: false })
  })

  it('keeps a single invalid document empty', () => {
    const result = analyzeManifest('apiVersion: v1\nkind: Pod\nmetadata:\n  name: [invalid')
    expect(result.valid).toBe(false)
    expect(result.graph.nodes).toEqual([])
  })
})

describe('parser diagnostics across files', () => {
  it('keeps a YAML syntax error from every broken file with distinct ids', () => {
    const result = analyzeManifestSet([
      { fileName: 'first.yaml', source: 'apiVersion: v1\nkind: ConfigMap\nmetadata: [broken\n' },
      { fileName: 'second.yaml', source: 'apiVersion: v1\nkind: ConfigMap\nmetadata: [broken\n' },
    ])
    const syntaxErrors = result.diagnostics.filter((diagnostic) => diagnostic.id.startsWith('yaml-error-'))
    expect(syntaxErrors.map((diagnostic) => diagnostic.file)).toEqual(['first.yaml', 'second.yaml'])
    expect(new Set(syntaxErrors.map((diagnostic) => diagnostic.id)).size).toBe(2)
  })
})
