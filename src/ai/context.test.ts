// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import type { ResourceNode } from '../core'
import type { DriftEntry } from '../observed/drift'
import type { TelemetryQueryResult, TelemetrySeries } from '../telemetry/types'
import { buildAIContext, serializeAIContext, validateAIContext } from './context'

const canonicalId = 'apps/Deployment/default/shop'
const observation = {
  uid: '7e3e2e6f-4dd4-4bd4-a59c-82ee12999a90',
  resourceVersion: '17',
  generation: 3,
  observedAt: '2026-12-06T12:00:00Z',
  context: 'selected-context',
}

function rawDeployment(replicas: number, overrides: Record<string, unknown> = {}) {
  return {
    apiVersion: 'apps/v1',
    kind: 'Deployment',
    metadata: {
      name: 'shop',
      namespace: 'default',
      labels: { app: 'shop' },
      annotations: { 'example.com/safe-note': 'not included' },
      managedFields: [{ manager: 'not-included' }],
    },
    spec: { replicas },
    status: { replicas: 99 },
    unrelated: 'not included',
    ...overrides,
  }
}

function node(overrides: Partial<ResourceNode> = {}): ResourceNode {
  return {
    id: 'node-id-must-not-replace-the-canonical-entry-id',
    kind: 'Deployment',
    name: 'shop',
    namespace: 'default',
    scope: 'namespaced',
    category: 'workload',
    provenance: 'declared',
    labels: { app: 'shop' },
    containers: [],
    raw: rawDeployment(2),
    synthetic: false,
    ...overrides,
  }
}

function entry(overrides: Partial<DriftEntry> = {}): DriftEntry {
  return {
    id: canonicalId,
    status: 'modified',
    desired: node(),
    observed: node({
      id: canonicalId,
      provenance: 'observed',
      observed: observation,
      raw: rawDeployment(3),
    }),
    changedPaths: ['spec.replicas'],
    unknownPaths: [],
    ...overrides,
  }
}

function series(overrides: Partial<TelemetrySeries> = {}): TelemetrySeries {
  return {
    metric: 'http_requests_per_second',
    labels: { service: 'api', code: '200', pod: 'not-included' },
    values: [
      { timestamp: '2026-12-06T12:00:00Z', value: '1.25' },
      { timestamp: '2026-12-06T12:00:15Z', value: '2.50' },
      { timestamp: '2026-12-06T12:00:30Z', value: '3.75' },
      { timestamp: '2026-12-06T12:00:45Z', value: '4.00' },
    ],
    ...overrides,
  }
}

function telemetry(seriesValues: TelemetrySeries[] = [series()]): TelemetryQueryResult {
  return {
    jobId: '11111111-1111-4111-8111-111111111111',
    status: 'complete',
    provider: 'prometheus',
    resultType: 'matrix',
    series: seriesValues,
    warnings: [],
    provenance: {
      queriedAt: '2026-12-06T12:00:45Z',
      start: '2026-12-06T12:00:00Z',
      end: '2026-12-06T12:00:45Z',
      stepSeconds: 15,
    },
  }
}

function unicodeContext(spec: Record<string, unknown>) {
  return {
    resources: [{
      id: 'core/Namespace/<cluster>/team',
      apiVersion: 'v1',
      kind: 'Namespace',
      name: 'team',
      namespace: '',
      desired: {
        apiVersion: 'v1',
        kind: 'Namespace',
        metadata: { name: 'team', namespace: '' },
        spec,
      },
    }],
    telemetry: [],
  }
}

function caught(run: () => unknown): unknown {
  try {
    run()
  } catch (error) {
    return error
  }
  throw new Error('Expected the operation to throw.')
}

describe('AI sanitized context', () => {
  it('emits the exact canonical, independently sanitized desired and observed JSON', () => {
    const input = entry()
    const desiredRaw = input.desired!.raw!
    const observedRaw = input.observed!.raw!

    const context = buildAIContext([input])

    expect(JSON.parse(JSON.stringify(context))).toEqual({
      resources: [{
        id: canonicalId,
        apiVersion: 'apps/v1',
        kind: 'Deployment',
        name: 'shop',
        namespace: 'default',
        labels: { app: 'shop' },
        desired: {
          apiVersion: 'apps/v1',
          kind: 'Deployment',
          metadata: { name: 'shop', namespace: 'default', labels: { app: 'shop' } },
          spec: { replicas: 2 },
        },
        observed: {
          apiVersion: 'apps/v1',
          kind: 'Deployment',
          metadata: { name: 'shop', namespace: 'default', labels: { app: 'shop' } },
          spec: { replicas: 3 },
        },
        observation: {
          uid: observation.uid,
          resourceVersion: '17',
          generation: 3,
          observedAt: observation.observedAt,
        },
        drift: { status: 'modified', changedPaths: ['spec.replicas'], unknownPaths: [] },
      }],
      telemetry: [],
    })
    expect(JSON.stringify(context)).not.toContain('"status":{')
    expect(JSON.stringify(context)).not.toContain('annotations')
    expect(JSON.stringify(context)).not.toContain('managedFields')
    expect(JSON.stringify(context)).not.toContain('selected-context')
    expect(desiredRaw.status).toEqual({ replicas: 99 })
    expect(observedRaw.spec).toEqual({ replicas: 3 })
  })

  it('preserves declared labels when observed metadata has no labels, without merging them into observed evidence', () => {
    const desired = node({
      kind: 'ConfigMap', name: 'observed-a', labels: { z: 'last', a: 'first' },
      raw: {
        apiVersion: 'v1', kind: 'ConfigMap',
        metadata: { name: 'observed-a', namespace: 'default', labels: { z: 'last', a: 'first' } },
        data: { visible: 'desired-observed-a' },
      },
    })
    const observed = node({
      kind: 'ConfigMap', name: 'observed-a', provenance: 'observed', observed: observation, labels: {},
      raw: {
        apiVersion: 'v1', kind: 'ConfigMap',
        metadata: { name: 'observed-a', namespace: 'default' },
        data: { visible: 'actual-observed-a' },
      },
    })
    const context = buildAIContext([entry({
      id: 'core/ConfigMap/default/observed-a', desired, observed,
      changedPaths: ['metadata.labels'],
    })])
    const resource = context.resources[0]
    expect(resource?.labels).toEqual({ a: 'first', z: 'last' })
    expect(resource?.observed?.metadata).not.toHaveProperty('labels')
    const serialized = serializeAIContext(context)
    expect(serialized).toContain('"labels":{"a":"first","z":"last"}')
    expect(JSON.parse(serialized)).toEqual(context)
  })

  it('preserves safe ConfigMap data but never emits data for another kind', () => {
    const configMap = node({
      id: 'core/ConfigMap/default/settings',
      kind: 'ConfigMap',
      name: 'settings',
      category: 'configuration',
      provenance: 'observed',
      observed: observation,
      raw: {
        apiVersion: 'v1',
        kind: 'ConfigMap',
        metadata: { name: 'settings', namespace: 'default', labels: { app: 'shop' } },
        data: { 'app.yaml': 'feature: enabled', greeting: 'hello' },
        binaryData: { omitted: 'aGVsbG8=' },
        status: { omitted: true },
      },
    })
    const deployment = node({ raw: rawDeployment(2, { data: { omitted: 'yes' } }) })

    const context = buildAIContext([
      entry({
        id: 'core/ConfigMap/default/settings',
        status: 'observed-only',
        desired: undefined,
        observed: configMap,
        changedPaths: [],
      }),
      entry({ desired: deployment, observed: undefined, status: 'desired-only', changedPaths: [] }),
    ])

    expect(context.resources[0]?.observed).toEqual({
      apiVersion: 'v1',
      kind: 'ConfigMap',
      metadata: { name: 'settings', namespace: 'default', labels: { app: 'shop' } },
      data: { 'app.yaml': 'feature: enabled', greeting: 'hello' },
    })
    expect(context.resources[1]?.desired).not.toHaveProperty('data')
    expect(JSON.stringify(context)).not.toContain('aGVsbG8=')
  })

  it('uses only telemetry allowlisted labels and at most three actual points', () => {
    const context = buildAIContext([], telemetry())

    expect(context.telemetry).toEqual([{
      provider: 'prometheus',
      metric: 'http_requests_per_second',
      labels: { service: 'api', code: '200' },
      points: [
        { timestamp: '2026-12-06T12:00:00Z', value: '1.25' },
        { timestamp: '2026-12-06T12:00:15Z', value: '2.50' },
        { timestamp: '2026-12-06T12:00:30Z', value: '3.75' },
      ],
    }])
    expect(JSON.stringify(context)).not.toContain('not-included')
    expect(JSON.stringify(context)).not.toContain('4.00')
  })

  it('preserves an empty metric and limits telemetry to eight series', () => {
    const many = Array.from({ length: 9 }, (_, index) => series({
      metric: index === 0 ? '' : `metric_${index}`,
      labels: {},
      values: [],
    }))

    const context = buildAIContext([], telemetry(many))

    expect(context.telemetry).toHaveLength(8)
    expect(context.telemetry?.[0]).toEqual({
      provider: 'prometheus', metric: '', labels: {}, points: [],
    })
  })

  it.each(['Secret', 'secret', 'SECRET', 'SecretList', 'secretlist'])(
    'rejects %s resources rather than redacting them into context',
    (kind) => {
      const secret = 'AI-SECRET-CANARY-7f49'
      const input = entry({
        desired: node({
          kind,
          raw: {
            apiVersion: 'v1',
            kind,
            metadata: { name: 'shop', namespace: 'default' },
            data: { harmless: secret },
          },
        }),
        observed: undefined,
      })

      const error = caught(() => buildAIContext([input]))

      expect(String(error)).not.toContain(secret)
      expect(JSON.stringify(error)).not.toContain(secret)
    },
  )

  it.each([
    ['a sensitive desired key', { spec: { password: 'AI-SECRET-CANARY-7f49' } }],
    ['a sensitive observed value', { spec: { note: 'authorization AI-SECRET-CANARY-7f49' } }],
    ['a client certificate key', { spec: { 'client-certificate-data': 'AI-SECRET-CANARY-7f49' } }],
    ['a stringData field', { stringData: { settings: 'AI-SECRET-CANARY-7f49' } }],
    ['a client key value', { spec: { pem: '-----BEGIN PRIVATE KEY-----\nAI-SECRET-CANARY-7f49' } }],
    ['a kubeconfig value', { data: { settings: 'kubeconfig AI-SECRET-CANARY-7f49' } }],
    ['a sensitive dropped annotation', {
      metadata: {
        name: 'shop',
        namespace: 'default',
        annotations: { 'example.com/note': 'credential AI-SECRET-CANARY-7f49' },
      },
    }],
    ['a manifest-bearing dropped annotation', {
      metadata: {
        name: 'shop',
        namespace: 'default',
        annotations: {
          'kubectl.kubernetes.io/last-applied-configuration':
            '{"apiVersion":"v1","kind":"ConfigMap","metadata":{"name":"embedded"}}',
        },
      },
    }],
    ['a manifest-bearing ConfigMap string', {
      data: { 'embedded.yaml': 'apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: embedded' },
    }],
  ])('rejects %s without reflecting its contents', (_name, rawOverride) => {
    const error = caught(() => buildAIContext([entry({
      desired: node({ raw: rawDeployment(2, rawOverride) }),
      observed: undefined,
    })]))

    expect(error).toMatchObject({ code: 'AI_INVALID_REQUEST', retryable: false })
    expect(String(error)).not.toContain('AI-SECRET-CANARY-7f49')
  })

  it('rejects sensitive drift and telemetry strings even when their source field is omitted', () => {
    const driftError = caught(() => buildAIContext([entry({
      changedPaths: ['spec.token'],
    })]))
    const telemetryError = caught(() => buildAIContext([], telemetry([series({
      labels: { service: 'password AI-SECRET-CANARY-7f49' },
    })])))

    expect(driftError).toMatchObject({ code: 'AI_INVALID_REQUEST' })
    expect(telemetryError).toMatchObject({ code: 'AI_INVALID_REQUEST' })
    expect(String(telemetryError)).not.toContain('AI-SECRET-CANARY-7f49')
  })

  it.each([
    ['JSON Unicode escapes', '{"\\u0061piVersion":"v1","\\u006bind":"\\u0053ecret","metadata":{"name":"embedded"},"stringData":{"note":"ESCAPED-MANIFEST-CANARY"}}'],
    ['YAML Unicode escapes', '"\\u0061piVersion": v1\n"\\u006bind": "\\u0053ecret"\nstringData:\n  note: ESCAPED-MANIFEST-CANARY'],
  ])('rejects an embedded Secret manifest with %s', (_name, embedded) => {
    const input = entry({
      id: 'core/ConfigMap/default/shop',
      status: 'desired-only',
      desired: node({
        id: 'core/ConfigMap/default/shop',
        kind: 'ConfigMap',
        category: 'configuration',
        raw: {
          apiVersion: 'v1',
          kind: 'ConfigMap',
          metadata: { name: 'shop', namespace: 'default' },
          data: { 'embedded.yaml': embedded },
        },
      }),
      observed: undefined,
      changedPaths: [],
    })

    const error = caught(() => buildAIContext([input]))

    expect(error).toMatchObject({ code: 'AI_INVALID_REQUEST' })
    expect(String(error)).not.toContain('ESCAPED-MANIFEST-CANARY')
  })

  it('strips annotations, status, and managedFields recursively from Pod templates', () => {
    const input = entry({
      observed: undefined,
      status: 'desired-only',
      changedPaths: [],
      desired: node({
        raw: rawDeployment(2, {
          spec: {
            replicas: 2,
            template: {
              metadata: {
                labels: { app: 'shop' },
                annotations: { 'example.com/safe': 'drop me' },
                managedFields: [{ manager: 'drop me' }],
              },
              spec: {
                containers: [{ name: 'app', image: 'app:v1', status: { ready: true } }],
              },
              status: { ready: true },
            },
          },
        }),
      }),
    })

    const context = buildAIContext([input])

    expect(context.resources[0]?.desired?.spec).toEqual({
      replicas: 2,
      template: {
        metadata: { labels: { app: 'shop' } },
        spec: { containers: [{ name: 'app', image: 'app:v1' }] },
      },
    })
    expect(JSON.stringify(context.resources[0]?.desired)).not.toContain('annotations')
    expect(JSON.stringify(context.resources[0]?.desired)).not.toContain('managedFields')
    expect(JSON.stringify(context.resources[0]?.desired)).not.toContain('"status"')
  })

  it.each([
    ['a fullwidth key', { spec: { 'ｐａｓｓｗｏｒｄ': 'UNICODE-CANARY-914' } }],
    ['a compatibility value', { spec: { note: 'paſſword UNICODE-CANARY-914' } }],
    ['a zero-width key', { spec: { 'pass\u200Bword': 'UNICODE-CANARY-914' } }],
    ['a zero-width value', { spec: { note: 'pass\u2060word UNICODE-CANARY-914' } }],
    ['a mathematical compatibility value', { spec: { note: '𝐩𝐚𝐬𝐬𝐰𝐨𝐫𝐝 UNICODE-CANARY-914' } }],
  ])('rejects %s after security normalization', (_name, rawOverride) => {
    const error = caught(() => buildAIContext([entry({
      desired: node({ raw: rawDeployment(2, rawOverride) }),
      observed: undefined,
    })]))

    expect(error).toMatchObject({ code: 'AI_INVALID_REQUEST' })
    expect(String(error)).not.toContain('UNICODE-CANARY-914')
  })

  it.each([
    'apps/Deployment/default/other',
    'core/Deployment/default/shop',
    'apps/Deployment/<cluster>/shop',
    'apps/Deployment/shop',
  ])('rejects non-canonical builder and external DTO identity %s', (id) => {
    const builderInput = entry({ id, observed: undefined, status: 'desired-only', changedPaths: [] })
    expect(() => buildAIContext([builderInput])).toThrow()

    const valid = buildAIContext([entry({ observed: undefined, status: 'desired-only', changedPaths: [] })])
    const invalid = structuredClone(valid)
    invalid.resources[0]!.id = id
    expect(() => validateAIContext(invalid)).toThrow()
  })

  it('uses the helper canonical JSON for HTML escapes, map order, and empty labels', () => {
    const input = {
      resources: [{
        id: 'core/Namespace/<cluster>/team',
        apiVersion: 'v1',
        kind: 'Namespace',
        name: 'team',
        namespace: '',
        labels: {},
        desired: {
          apiVersion: 'v1',
          kind: 'Namespace',
          metadata: { name: 'team', namespace: '', labels: {} },
          spec: { z: 'last', '2': 'two', a: '<safe>&', '10': 'ten' },
        },
      }],
      telemetry: [{ provider: 'prometheus', metric: '', labels: {}, points: [] }],
    }

    const serialized = serializeAIContext(input)
    const validated = validateAIContext(input)

    expect(serialized).toBe(String.raw`{"resources":[{"id":"core/Namespace/\u003ccluster\u003e/team","apiVersion":"v1","kind":"Namespace","name":"team","namespace":"","desired":{"apiVersion":"v1","kind":"Namespace","metadata":{"name":"team","namespace":""},"spec":{"10":"ten","2":"two","a":"\u003csafe\u003e\u0026","z":"last"}}}],"telemetry":[{"provider":"prometheus","metric":"","labels":{},"points":[]}]}`)
    expect(validated.resources[0]!.desired!.spec).toEqual({ a: '<safe>&', '10': 'ten', '2': 'two', z: 'last' })
    expect(validated.resources[0]).not.toHaveProperty('labels')
    expect(validated.resources[0]!.desired!.metadata).not.toHaveProperty('labels')
    expect(validated.telemetry?.[0]?.labels).toEqual({})
  })

  it.each([
    ['an isolated high surrogate value', { note: 'bad\uD800' }],
    ['an isolated low surrogate value', { note: 'bad\uDC00' }],
    ['a high surrogate followed by a non-low surrogate', { note: 'bad\uD800A' }],
    ['an isolated surrogate object key', { 'bad\uD800': 'value' }],
  ])('rejects %s instead of diverging from Go UTF-8 replacement', (_name, spec) => {
    const error = caught(() => serializeAIContext(unicodeContext(spec)))

    expect(error).toMatchObject({ code: 'AI_INVALID_REQUEST', retryable: false })
  })

  it('preserves valid supplementary Unicode across canonical serialization', () => {
    const serialized = serializeAIContext(unicodeContext({
      'emoji-🙂': 'value-🙂',
      mathematical: '\uD835\uDC1A',
    }))

    expect(serialized).toContain('"emoji-🙂":"value-🙂"')
    expect(serialized).toContain('"mathematical":"𝐚"')
    expect(JSON.parse(serialized).resources[0].desired.spec).toEqual({
      'emoji-🙂': 'value-🙂',
      mathematical: '𝐚',
    })
  })

  it('accepts canonical core default and cluster-scoped identities', () => {
    const namespaced = buildAIContext([entry({
      id: 'core/ConfigMap/default/shop',
      status: 'desired-only',
      desired: node({
        id: 'core/ConfigMap/default/shop',
        kind: 'ConfigMap',
        namespace: '',
        raw: {
          apiVersion: 'v1',
          kind: 'ConfigMap',
          metadata: { name: 'shop', namespace: '' },
          data: { greeting: 'hello' },
        },
      }),
      observed: undefined,
      changedPaths: [],
    })])
    const cluster = buildAIContext([entry({
      id: 'core/Namespace/<cluster>/team',
      status: 'desired-only',
      desired: node({
        id: 'core/Namespace/<cluster>/team',
        kind: 'Namespace',
        name: 'team',
        namespace: '',
        scope: 'cluster',
        raw: { apiVersion: 'v1', kind: 'Namespace', metadata: { name: 'team' }, spec: {} },
      }),
      observed: undefined,
      changedPaths: [],
    })])

    expect(namespaced.resources[0]?.id).toBe('core/ConfigMap/default/shop')
    expect(cluster.resources[0]?.id).toBe('core/Namespace/<cluster>/team')
    expect(() => validateAIContext(structuredClone(namespaced))).not.toThrow()
    expect(() => validateAIContext(structuredClone(cluster))).not.toThrow()
  })

  it.each([
    ['declared provenance and no metadata', node({ id: canonicalId, raw: rawDeployment(3) })],
    ['observed provenance without metadata', node({
      id: canonicalId,
      provenance: 'observed',
      raw: rawDeployment(3),
    })],
    ['metadata with declared provenance', node({
      id: canonicalId,
      observed: observation,
      raw: rawDeployment(3),
    })],
  ])('rejects an observed payload with %s', (_name, observed) => {
    expect(() => buildAIContext([entry({ observed })])).toThrow()
  })

  it('requires observation metadata on an external observed DTO and returns a detached DTO', () => {
    const valid = buildAIContext([entry()])
    const invalid = structuredClone(valid)
    delete invalid.resources[0]!.observation
    expect(() => validateAIContext(invalid)).toThrow()

    const detached = validateAIContext(valid)
    valid.resources[0]!.desired!.spec = { replicas: 99 }
    expect(detached.resources[0]?.desired?.spec).toEqual({ replicas: 2 })
    expect(detached).not.toBe(valid)
    expect(detached.resources[0]).not.toBe(valid.resources[0])
  })

  it('enforces eight resources and the 64 KiB serialized context cap', () => {
    const entries = Array.from({ length: 9 }, (_, index) => entry({ id: `${canonicalId}-${index}` }))
    const oversized = entry({
      desired: node({
        kind: 'ConfigMap',
        raw: {
          apiVersion: 'v1',
          kind: 'ConfigMap',
          metadata: { name: 'shop', namespace: 'default' },
          data: { large: 'x'.repeat(64 * 1024) },
        },
      }),
      observed: undefined,
    })

    expect(() => buildAIContext(entries)).toThrow()
    expect(() => buildAIContext([oversized])).toThrow()
  })
})
