// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { stringify } from 'yaml'
import {
  analyzeManifest,
  buildResourceGraph,
  matchesLabels,
  parseManifest,
  redactResource,
} from './index'

function deploymentDocument(replicas: unknown = 3): string {
  return `apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
  namespace: shop
  labels:
    app: web
spec:
  replicas: ${String(replicas)}
  selector:
    matchLabels:
      app: web
  template:
    metadata:
      labels:
        app: web
        tier: frontend
    spec:
      containers:
        - name: web
          image: nginx:1.27
          ports:
            - name: http
              containerPort: 8080
              protocol: TCP
        - name: metrics
          image: example/metrics:v2
          ports:
            - containerPort: 9090
`
}

function workloadManifest(replicas: unknown = 3): string {
  return `${deploymentDocument(replicas)}---
apiVersion: v1
kind: Service
metadata:
  name: web
  namespace: shop
spec:
  selector:
    app: web
  ports:
    - port: 80
      targetPort: 8080
`
}

function expectedPods(result: ReturnType<typeof analyzeManifest>) {
  return result.graph.nodes.filter(
    (node) => node.kind === 'Pod' && node.provenance === 'expected',
  )
}

describe('manifest parsing', () => {
  it('parses multiple documents, skips empty documents, and preserves source locations', () => {
    const source = `${deploymentDocument()}---
# an empty document
---
apiVersion: v1
kind: Service
metadata:
  name: web
  namespace: shop
spec:
  selector:
    app: web
`
    const parsed = parseManifest(source, 'manifests/shop.yaml')

    expect(parsed.valid).toBe(true)
    expect(parsed.resources).toHaveLength(2)
    expect(parsed.resources.map((resource) => resource.kind)).toEqual(['Deployment', 'Service'])
    expect(parsed.resources[0]?.source).toMatchObject({
      file: 'manifests/shop.yaml',
      document: 0,
      line: 1,
      column: 1,
    })

    const lines = source.split('\n')
    const serviceApiVersionLine = lines.findIndex(
      (line, index) => index > 0 && line === 'apiVersion: v1',
    )
    expect(parsed.resources[1]?.source).toMatchObject({
      file: 'manifests/shop.yaml',
      document: 2,
      line: serviceApiVersionLine + 1,
      column: 1,
    })
    expect(parsed.resources[0]?.spec.replicas).toBe(3)
    expect(parsed.resources[0]?.raw.kind).toBe('Deployment')
  })

  it('defaults namespaced resources and keeps known cluster-scoped resources cluster-scoped', () => {
    const source = `apiVersion: v1
kind: Pod
metadata:
  name: defaulted
---
apiVersion: v1
kind: Namespace
metadata:
  name: cluster-scoped
`
    const parsed = parseManifest(source)

    expect(parsed.valid).toBe(true)
    expect(parsed.resources[0]?.namespace).toBe('default')
    expect(parsed.resources[1]?.namespace).toBe('')
  })

  it('returns syntax diagnostics with positions for malformed YAML', () => {
    const result = analyzeManifest(
      'apiVersion: v1\nkind: Pod\nmetadata:\n  name: [unterminated',
      'broken.yaml',
    )

    expect(result.valid).toBe(false)
    expect(result.graph.nodes).toEqual([])
    expect(result.graph.edges).toEqual([])
    expect(result.diagnostics.some((diagnostic) => diagnostic.severity === 'error')).toBe(true)
    expect(result.diagnostics[0]).toMatchObject({ file: 'broken.yaml' })
    expect(result.diagnostics[0]?.line).toBeGreaterThan(0)
    expect(result.diagnostics[0]?.column).toBeGreaterThan(0)
  })

  it('reports missing required resource fields', () => {
    const parsed = parseManifest(`kind: Pod
metadata:
  name: missing-api-version
---
apiVersion: v1
metadata:
  name: missing-kind
---
apiVersion: v1
kind: Pod
metadata: {}
`)

    expect(parsed.valid).toBe(false)
    const messages = parsed.diagnostics.map((diagnostic) => diagnostic.message).join('\n')
    expect(messages).toContain('apiVersion')
    expect(messages).toContain('kind')
    expect(messages).toContain('metadata.name')
    expect(parsed.resources).toEqual([])
  })

  it('detects duplicate resources deterministically and invalidates analysis', () => {
    const pod = `apiVersion: v1
kind: Pod
metadata:
  name: repeated
spec:
  containers: []
`
    const parsed = parseManifest(`${pod}---\n${pod}`)
    const analyzed = analyzeManifest(`${pod}---\n${pod}`)

    expect(parsed.valid).toBe(false)
    expect(parsed.resources).toHaveLength(1)
    expect(parsed.diagnostics.filter((diagnostic) => diagnostic.message.includes('Duplicate Pod'))).toHaveLength(1)
    expect(analyzed.valid).toBe(false)
    expect(analyzed.graph.nodes).toHaveLength(1)
    expect(analyzed.graph.nodes[0]?.kind).toBe('Pod')
    expect(analyzed.documents[0]?.valid).toBe(true)
    expect(analyzed.documents[1]).toMatchObject({ valid: false, stale: false })
  })

  it('accepts a manifest of 1.5 MiB', () => {
    const large = stringify({ apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: 'big' }, data: { blob: 'x'.repeat(1.5 * 1024 * 1024) } })
    const parsed = parseManifest(large)

    expect(parsed.valid).toBe(true)
    expect(parsed.diagnostics.some((diagnostic) => diagnostic.id === 'manifest-size-limit')).toBe(false)
  })

  it('rejects oversized input and excessive document counts', () => {
    const oversized = parseManifest('#'.repeat(4 * 1024 * 1024 + 1))
    const documents = Array.from({ length: 1001 }, (_, index) => `apiVersion: v1
kind: ConfigMap
metadata:
  name: config-${index}
`).join('---\n')
    const excessive = parseManifest(documents)

    expect(oversized.valid).toBe(false)
    expect(oversized.diagnostics[0]?.message).toContain('4 MiB')
    expect(excessive.valid).toBe(false)
    expect(excessive.diagnostics[0]?.message).toContain('limit is 1000')
  })
})

describe('resource graph', () => {
  it('expands a realistic Deployment and connects its Service to expected Pods', () => {
    const result = analyzeManifest(workloadManifest(3), 'shop.yaml')

    expect(result.valid).toBe(true)
    expect(result.resources).toHaveLength(2)
    expect(result.graph.nodes).toHaveLength(6)

    const deployment = result.graph.nodes.find((node) => node.kind === 'Deployment')
    const replicaSets = result.graph.nodes.filter(
      (node) => node.kind === 'ReplicaSet' && node.provenance === 'expected',
    )
    const pods = expectedPods(result)
    expect(deployment?.replicas).toBe(3)
    expect(replicaSets).toHaveLength(1)
    expect(replicaSets[0]).toMatchObject({
      name: 'web · expected ReplicaSet',
      synthetic: true,
      resourceId: deployment?.id,
      replicas: 3,
    })
    expect(pods.map((pod) => pod.name)).toEqual(
      Array.from({ length: 3 }, (_, index) => `web · expected Pod ${index + 1}`),
    )

    for (const pod of pods) {
      expect(pod.labels).toEqual({ app: 'web', tier: 'frontend' })
      expect(pod.containers.map((container) => container.name)).toEqual(['web', 'metrics'])
      expect(pod.containers[0]?.ports).toEqual([
        { containerPort: 8080, name: 'http', protocol: 'TCP' },
      ])
      expect(pod.containers[1]?.image).toBe('example/metrics:v2')
    }

    const deploymentEdges = result.graph.edges.filter((edge) => edge.source === deployment?.id)
    const replicaSetEdges = result.graph.edges.filter((edge) => edge.source === replicaSets[0]?.id)
    expect(deploymentEdges).toHaveLength(1)
    expect(deploymentEdges[0]?.type).toBe('inferred')
    expect(deploymentEdges[0]?.explanation).toContain('Expected controller behaviour')
    expect(replicaSetEdges).toHaveLength(3)
    expect(replicaSetEdges.every((edge) => edge.explanation.includes('not an observed object'))).toBe(true)

    const service = result.resources.find((resource) => resource.kind === 'Service')
    const selectorEdges = result.graph.edges.filter((edge) => edge.type === 'selector')
    expect(selectorEdges).toHaveLength(3)
    expect(selectorEdges.every((edge) => edge.source === service?.id)).toBe(true)
    expect(selectorEdges.map((edge) => edge.target).sort()).toEqual(pods.map((pod) => pod.id).sort())
    expect(selectorEdges[0]?.matchedLabels).toEqual({ app: 'web' })
    expect(selectorEdges[0]?.explanation).toContain('app=web')
  })

  it('derives the next graph from changed replicas without retained module state', () => {
    const original = analyzeManifest(workloadManifest(3))
    const changed = analyzeManifest(workloadManifest(5))

    expect(expectedPods(original)).toHaveLength(3)
    expect(expectedPods(changed)).toHaveLength(5)
    expect(changed.graph.nodes.filter((node) => node.provenance === 'declared')).toHaveLength(2)
    expect(changed.graph.nodes.find((node) => node.kind === 'Deployment')?.replicas).toBe(5)
    expect(changed.graph.edges.filter((edge) => edge.type === 'selector')).toHaveLength(5)
    expect(expectedPods(original)).toHaveLength(3)
  })

  it('defaults replicas to one', () => {
    const source = deploymentDocument().replace('  replicas: 3\n', '')
    const result = analyzeManifest(source)

    expect(result.valid).toBe(true)
    expect(result.graph.nodes.find((node) => node.kind === 'Deployment')?.replicas).toBe(1)
    expect(expectedPods(result)).toHaveLength(1)
  })

  it('retains zero replicas and creates no expected Pods', () => {
    const result = analyzeManifest(workloadManifest(0))

    expect(result.valid).toBe(true)
    expect(result.graph.nodes.find((node) => node.kind === 'Deployment')?.replicas).toBe(0)
    expect(result.graph.nodes.filter((node) => node.kind === 'ReplicaSet')).toHaveLength(1)
    expect(expectedPods(result)).toHaveLength(0)
    expect(result.graph.edges.filter((edge) => edge.type === 'inferred')).toHaveLength(1)
    expect(result.diagnostics.some((diagnostic) => diagnostic.message.includes('matched no declared or expected Pods'))).toBe(true)
  })

  it('caps expected Pods at 500, retains true replicas, and warns about omissions', () => {
    const result = analyzeManifest(deploymentDocument(505))

    expect(result.valid).toBe(true)
    const group = result.graph.nodes.find((node) => node.kind === 'PodGroup')
    expect(group?.members).toHaveLength(500)
    expect(result.graph.nodes.filter((node) => node.kind === 'Pod')).toHaveLength(0)
    expect(result.graph.nodes.find((node) => node.kind === 'Deployment')?.replicas).toBe(505)
    expect(result.graph.nodes.find((node) => node.kind === 'ReplicaSet')?.replicas).toBe(505)
    expect(result.diagnostics.some((diagnostic) =>
      diagnostic.severity === 'warning' && diagnostic.message.includes('omitting the additional expected Pods'),
    )).toBe(true)
  })

  it.each([-1, 1.5, 'three', '.inf'])('rejects invalid Deployment replicas: %j', (replicas) => {
    const result = analyzeManifest(deploymentDocument(replicas))

    expect(result.valid).toBe(false)
    expect(result.graph.nodes).toEqual([])
    expect(result.graph.edges).toEqual([])
    expect(result.diagnostics.some((diagnostic) =>
      diagnostic.severity === 'error' && diagnostic.message.includes('nonnegative finite integer'),
    )).toBe(true)
  })

  it('normalizes an unknown kind without throwing', () => {
    const result = analyzeManifest(`apiVersion: example.com/v1
kind: Widget
metadata:
  name: custom
spec:
  arbitrary:
    nested: true
`)

    expect(result.valid).toBe(true)
    expect(result.graph.nodes).toHaveLength(1)
    expect(result.graph.nodes[0]).toMatchObject({
      kind: 'Widget',
      category: 'unknown',
      namespace: '',
      scope: 'unknown',
      synthetic: false,
    })
    expect(result.graph.nodes[0]?.raw?.spec).toEqual({ arbitrary: { nested: true } })
  })
})

describe('Service selector relationships', () => {
  it('uses normal empty-selector semantics in matchesLabels', () => {
    expect(matchesLabels({}, {})).toBe(true)
    expect(matchesLabels({}, { app: 'web' })).toBe(true)
    expect(matchesLabels({ app: 'web' }, { app: 'web', extra: 'allowed' })).toBe(true)
    expect(matchesLabels({ app: 'web' }, { app: 'other' })).toBe(false)
  })

  it('matches every exact selector label while allowing extra Pod labels', () => {
    const result = analyzeManifest(`apiVersion: v1
kind: Pod
metadata:
  name: declared
  labels:
    app: web
    tier: frontend
    extra: allowed
spec:
  containers:
    - name: app
      image: example/app:v1
      ports:
        - containerPort: 3000
---
apiVersion: v1
kind: Service
metadata:
  name: exact
spec:
  selector:
    app: web
    tier: frontend
`)

    expect(result.valid).toBe(true)
    const declaredPod = result.graph.nodes.find(
      (node) => node.kind === 'Pod' && node.provenance === 'declared',
    )
    const selectorEdges = result.graph.edges.filter((edge) => edge.type === 'selector')
    expect(selectorEdges).toHaveLength(1)
    expect(selectorEdges[0]?.target).toBe(declaredPod?.id)
    expect(selectorEdges[0]?.matchedLabels).toEqual({ app: 'web', tier: 'frontend' })
    expect(selectorEdges[0]?.matchedLabels).not.toHaveProperty('extra')
    expect(declaredPod?.containers).toEqual([
      { name: 'app', image: 'example/app:v1', ports: [{ containerPort: 3000 }] },
    ])
  })

  it('does not match mismatched labels, names, or Pods in another namespace', () => {
    const result = analyzeManifest(`apiVersion: v1
kind: Pod
metadata:
  name: web
  labels:
    app: other
spec:
  containers: []
---
apiVersion: v1
kind: Pod
metadata:
  name: web
  namespace: production
  labels:
    app: web
spec:
  containers: []
---
apiVersion: v1
kind: Service
metadata:
  name: web
  namespace: default
spec:
  selector:
    app: web
`)

    expect(result.valid).toBe(true)
    expect(result.graph.edges.filter((edge) => edge.type === 'selector')).toEqual([])
    expect(result.diagnostics.some((diagnostic) =>
      diagnostic.severity === 'warning' &&
      diagnostic.message.includes('Service "default/web"') &&
      diagnostic.message.includes('app=web'),
    )).toBe(true)
  })

  it('never lets an empty Service selector match all Pods', () => {
    const result = analyzeManifest(`apiVersion: v1
kind: Pod
metadata:
  name: declared
  labels:
    app: web
spec:
  containers: []
---
apiVersion: v1
kind: Service
metadata:
  name: empty
spec:
  selector: {}
`)

    expect(result.valid).toBe(true)
    expect(result.graph.edges.filter((edge) => edge.type === 'selector')).toEqual([])
    expect(result.diagnostics.some((diagnostic) =>
      diagnostic.severity === 'info' && diagnostic.message.includes('EndpointSlice'),
    )).toBe(true)
    expect(result.diagnostics.some((diagnostic) => diagnostic.message.includes('matched no'))).toBe(false)
  })
})

describe('Secret redaction', () => {
  it('deep clones and redacts every Secret data and stringData value without mutation', () => {
    const raw = {
      apiVersion: 'v1',
      kind: 'Secret',
      metadata: { name: 'credentials', labels: { app: 'web' } },
      data: { password: 'c2VjcmV0', token: 'YWJj' },
      stringData: { username: 'admin', password: 'plain-secret' },
      unrelated: { nested: ['preserved'] },
    }
    const original = JSON.parse(JSON.stringify(raw)) as typeof raw
    const redacted = redactResource(raw)

    expect(redacted).not.toBe(raw)
    expect(redacted.data).toEqual({ password: '••••••', token: '••••••' })
    expect(redacted.stringData).toEqual({ username: '••••••', password: '••••••' })
    expect(redacted.unrelated).toEqual({ nested: ['preserved'] })
    expect(raw).toEqual(original)

    const metadata = redacted.metadata as Record<string, unknown>
    metadata.name = 'changed'
    expect(raw.metadata.name).toBe('credentials')
  })

  it.each([
    { field: 'data', value: 'scalar-secret' },
    { field: 'data', value: ['array-secret'] },
    { field: 'stringData', value: 'scalar-secret' },
    { field: 'stringData', value: ['array-secret'] },
    { field: 'stringData', value: null },
  ])('replaces non-mapping $field values fail-closed without mutation', ({ field, value }) => {
    const raw: Record<string, unknown> = { kind: 'Secret', [field]: value }
    const original = JSON.stringify(raw)
    const redacted = redactResource(raw)

    expect(Object.hasOwn(redacted, field)).toBe(true)
    expect(redacted[field]).toBe('••••••')
    expect(redacted).not.toHaveProperty(field === 'data' ? 'stringData' : 'data')
    expect(JSON.stringify(raw)).toBe(original)
  })

  it('is idempotent for mapping and non-mapping Secret fields', () => {
    const once = redactResource({
      kind: 'Secret',
      data: { password: 'secret' },
      stringData: ['secret'],
    })
    const serialized = JSON.stringify(once)
    const twice = redactResource(once)

    expect(once.data).toEqual({ password: '••••••' })
    expect(once.stringData).toBe('••••••')
    expect(twice).toEqual(once)
    expect(twice).not.toBe(once)
    expect(JSON.stringify(once)).toBe(serialized)
  })

  it('deep clones non-Secret resources without redacting their fields', () => {
    const raw = { kind: 'ConfigMap', data: { visible: 'value' } }
    const redacted = redactResource(raw)

    expect(redacted).toEqual(raw)
    expect(redacted).not.toBe(raw)
    expect(redacted.data).not.toBe(raw.data)
  })

  it('redacts Secret values from the entire graph while preserving normalized source raw', () => {
    const result = analyzeManifest(`apiVersion: v1
kind: Secret
metadata:
  name: credentials
data:
  password: highly-sensitive-value
`)

    expect(result.valid).toBe(true)
    expect(JSON.stringify(result.graph)).not.toContain('highly-sensitive-value')
    expect(result.resources[0]?.raw.data).toEqual({ password: 'highly-sensitive-value' })
    expect(result.graph.nodes[0]?.raw?.data).toEqual({ password: '••••••' })
  })

  it('redacts hostile __proto__ keys without inherited plaintext for data and stringData', () => {
    const result = analyzeManifest(`apiVersion: v1
kind: Secret
metadata:
  name: hostile
data: { __proto__: { password: highly-sensitive-value } }
stringData: { __proto__: { password: highly-sensitive-value } }
`)

    expect(result.valid).toBe(true)
    const sourceRaw = result.resources[0]?.raw as Record<string, unknown>
    const sourceData = sourceRaw.data as Record<string, unknown>
    const sourceStringData = sourceRaw.stringData as Record<string, unknown>
    expect(Object.hasOwn(sourceData, '__proto__')).toBe(true)
    expect(Object.hasOwn(sourceStringData, '__proto__')).toBe(true)
    expect((sourceData['__proto__'] as Record<string, unknown>).password).toBe('highly-sensitive-value')
    expect((sourceStringData['__proto__'] as Record<string, unknown>).password).toBe('highly-sensitive-value')

    const graphRaw = result.graph.nodes[0]?.raw as Record<string, unknown>
    const data = graphRaw.data as Record<string, unknown>
    const stringData = graphRaw.stringData as Record<string, unknown>
    for (const values of [data, stringData]) {
      expect(values.password).toBeUndefined()
      expect(Object.hasOwn(values, 'password')).toBe(false)
      expect(Object.hasOwn(values, '__proto__')).toBe(true)
      expect(values['__proto__']).toBe('••••••')
      expect(Object.getPrototypeOf(values)).toBeNull()
    }

    const redactedAgain = redactResource(graphRaw)
    const dataAgain = redactedAgain.data as Record<string, unknown>
    const stringDataAgain = redactedAgain.stringData as Record<string, unknown>
    expect(dataAgain.password).toBeUndefined()
    expect(stringDataAgain.password).toBeUndefined()
    expect(dataAgain['__proto__']).toBe('••••••')
    expect(stringDataAgain['__proto__']).toBe('••••••')
    expect(Object.getPrototypeOf(dataAgain)).toBeNull()
    expect(Object.getPrototypeOf(stringDataAgain)).toBeNull()
    expect((sourceData['__proto__'] as Record<string, unknown>).password).toBe('highly-sensitive-value')
    expect((sourceStringData['__proto__'] as Record<string, unknown>).password).toBe('highly-sensitive-value')
  })
})

describe('buildResourceGraph', () => {
  it('preserves initial diagnostics without mutating the input array', () => {
    const parsed = parseManifest(deploymentDocument(1))
    const initial = [{ id: 'existing', severity: 'info' as const, message: 'retained' }]
    const graph = buildResourceGraph(parsed.resources, initial)

    expect(initial).toHaveLength(1)
    expect(graph.diagnostics[0]).toEqual(initial[0])
    expect(graph.diagnostics).not.toBe(initial)
  })
})
