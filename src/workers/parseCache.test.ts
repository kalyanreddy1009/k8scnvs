// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vitest'
import { analyzeManifestSet, parseManifest } from '../core'
import { createParseCache } from './parseCache'

const SERVICE_FILE = `apiVersion: v1
kind: Service
metadata:
  name: web
  namespace: shop
spec:
  selector:
    app: web
  ports:
    - port: 80
      targetPort: http
`

const DEPLOYMENT_FILE = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
  namespace: shop
spec:
  replicas: 2
  selector:
    matchLabels:
      app: web
  template:
    metadata:
      labels:
        app: web
    spec:
      containers:
        - name: web
          image: example/web:v1
          ports:
            - name: http
              containerPort: 8080
`

const STATEFULSET_FILE = `apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: db
  namespace: shop
spec:
  serviceName: db
  replicas: 2
  selector:
    matchLabels:
      app: db
  template:
    metadata:
      labels:
        app: db
    spec:
      containers:
        - name: db
          image: example/db:v1
  volumeClaimTemplates:
    - metadata:
        name: data
      spec:
        accessModes: [ReadWriteOnce]
        resources:
          requests:
            storage: 1Gi
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: broken
data: [
`

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const child of Object.values(value as object)) deepFreeze(child)
  }
  return value
}

describe('parse cache', () => {
  it('parses an unchanged file only once', () => {
    const parse = vi.fn(parseManifest)
    const cache = createParseCache(parse)

    const first = cache.parse(SERVICE_FILE, 'service.yaml')
    const second = cache.parse(SERVICE_FILE, 'service.yaml')

    expect(parse).toHaveBeenCalledTimes(1)
    expect(second).toBe(first)
  })

  it('parses again when the source of a file changes', () => {
    const parse = vi.fn(parseManifest)
    const cache = createParseCache(parse)

    cache.parse(SERVICE_FILE, 'service.yaml')
    cache.parse(`${SERVICE_FILE}# edited\n`, 'service.yaml')

    expect(parse).toHaveBeenCalledTimes(2)
  })

  it('forgets files that are no longer present', () => {
    const parse = vi.fn(parseManifest)
    const cache = createParseCache(parse)

    cache.parse(SERVICE_FILE, 'service.yaml')
    cache.parse(DEPLOYMENT_FILE, 'deployment.yaml')
    cache.keepOnly(['deployment.yaml'])
    cache.parse(DEPLOYMENT_FILE, 'deployment.yaml')
    cache.parse(SERVICE_FILE, 'service.yaml')

    expect(parse).toHaveBeenCalledTimes(3)
  })

  it('analysis parses only the files that changed between two runs', () => {
    const parse = vi.fn(parseManifest)
    const cache = createParseCache(parse)
    const inputs = [
      { fileName: 'service.yaml', source: SERVICE_FILE },
      { fileName: 'deployment.yaml', source: DEPLOYMENT_FILE },
    ]

    const first = analyzeManifestSet(inputs, undefined, cache.parse)
    const second = analyzeManifestSet(
      [inputs[0]!, { fileName: 'deployment.yaml', source: `${DEPLOYMENT_FILE}# edited\n` }],
      first,
      cache.parse,
    )

    expect(parse).toHaveBeenCalledTimes(3)
    expect(second.resources.map((resource) => resource.id)).toEqual(first.resources.map((resource) => resource.id))
  })

  it('shares results that stay unchanged when every parse result is deep-frozen', () => {
    const cache = createParseCache((source, fileName) => deepFreeze(parseManifest(source, fileName)))
    const inputs = [
      { fileName: 'service.yaml', source: SERVICE_FILE },
      { fileName: 'deployment.yaml', source: DEPLOYMENT_FILE },
      { fileName: 'statefulset.yaml', source: STATEFULSET_FILE },
    ]

    const first = analyzeManifestSet(inputs, undefined, cache.parse)
    const second = analyzeManifestSet(inputs, first, cache.parse)

    expect(first.resources.map((resource) => resource.kind)).toEqual(expect.arrayContaining(['Service', 'Deployment', 'StatefulSet']))
    expect(first.diagnostics.some((diagnostic) => diagnostic.severity === 'error')).toBe(true)
    expect(second.valid).toBe(first.valid)
    expect(second.graph.nodes.length).toBe(first.graph.nodes.length)
  })
})
