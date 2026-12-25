// SPDX-License-Identifier: AGPL-3.0-only
import type { ValidateFunction } from 'ajv'
import { describe, expect, it } from 'vitest'
import { formatManifest, schemaCompletions, validateManifestSchemas, type ValidatorLoader } from './schema'

const compiledLoaders: Record<string, () => Promise<{ default: ValidateFunction }>> = {
  'apps/v1/Deployment': () => import('./compiled/deployment-apps-v1'),
  'v1/Service': () => import('./compiled/service-v1'),
  'v1/ConfigMap': () => import('./compiled/configmap-v1'),
}

// Stands in for the real loader so tests can make a single resource fail without touching others.
const loadCompiled: ValidatorLoader = async (key) => {
  const load = compiledLoaders[key]
  if (!load) throw new Error(`no compiled validator for ${key}`)
  return (await load()).default
}

// v1/Service and v1/ConfigMap are used only by these load-failure tests, so earlier tests never cache them.
const service = 'apiVersion: v1\nkind: Service\nmetadata:\n  name: web\nspec:\n  ports:\n    - port: 80\n'
const configMap = 'apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: cfg\ndata:\n  key: value\n'

const deployment = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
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
        - name: app
          image: nginx:1.27
`

describe('offline Kubernetes schemas', () => {
  it('accepts a valid Deployment with the bundled strict schema', async () => {
    await expect(validateManifestSchemas(deployment, 'deployment.yaml')).resolves.toEqual([])
  })

  it('reports located full-schema errors without values', async () => {
    const invalid = deployment.replace('replicas: 2', 'replicas: "two"').replace('image: nginx:1.27', 'image: nginx:1.27\n      unexpected: true')
    const diagnostics = await validateManifestSchemas(invalid, 'deployment.yaml')

    expect(diagnostics.some((diagnostic) => diagnostic.path === 'spec.replicas' && diagnostic.severity === 'error')).toBe(true)
    expect(diagnostics.some((diagnostic) => diagnostic.message.includes('unexpected') || diagnostic.path?.includes('spec'))).toBe(true)
    expect(diagnostics.every((diagnostic) => diagnostic.file === 'deployment.yaml' && diagnostic.line! > 0)).toBe(true)
  })

  it('returns schema unavailable rather than blocking unknown custom resources', async () => {
    const source = 'apiVersion: example.com/v1\nkind: Widget\nmetadata:\n  name: custom\nspec:\n  anything: true\n'
    const diagnostics = await validateManifestSchemas(source, 'widget.yaml')

    expect(diagnostics).toHaveLength(1)
    expect(diagnostics[0]).toMatchObject({ severity: 'info', message: expect.stringContaining('schema unavailable') })
    expect(diagnostics[0]?.message).not.toContain('anything')
  })

  it('does not apply the core Service schema to Knative Services', async () => {
    const diagnostics = await validateManifestSchemas(
      'apiVersion: serving.knative.dev/v1\nkind: Service\nmetadata:\n  name: knative\n',
      'knative.yaml',
    )
    expect(diagnostics[0]?.message).toContain('schema unavailable')
  })

  it('validates List items and never includes Secret values in diagnostics', async () => {
    const source = `apiVersion: v1
kind: List
items:
  - apiVersion: v1
    kind: Pod
    metadata:
      name: invalid
    spec:
      containers: wrong
  - apiVersion: v1
    kind: Secret
    metadata:
      name: credentials
    stringData:
      password: highly-sensitive-value
`
    const diagnostics = await validateManifestSchemas(source, 'list.yaml')
    expect(diagnostics.some((diagnostic) => diagnostic.path?.startsWith('items[0]'))).toBe(true)
    expect(diagnostics.some((diagnostic) => diagnostic.message.includes('schema unavailable'))).toBe(false)
    expect(JSON.stringify(diagnostics)).not.toContain('highly-sensitive-value')
  })

  it('suggests real schema properties at the current parent', async () => {
    const offset = deployment.indexOf('  replicas')
    const completions = await schemaCompletions(deployment, offset)
    expect(completions.map((completion) => completion.label)).toEqual(expect.arrayContaining(['replicas', 'selector', 'template', 'strategy']))
    expect(await schemaCompletions('apiVersion: example.com/v1\nkind: Widget\nmetadata:\n  name: x\nspec:\n  ', 76)).toEqual([])
  })
})

describe('schema load failures', () => {
  it('does not cache a rejected validator load, so the next call retries', async () => {
    let attempts = 0
    const flaky: ValidatorLoader = (key) => {
      attempts += 1
      if (attempts === 1) return Promise.reject(new Error('chunk 404'))
      return loadCompiled(key)
    }

    const first = await validateManifestSchemas(service, 'service.yaml', flaky)
    const second = await validateManifestSchemas(service, 'service.yaml', flaky)

    expect(first).toHaveLength(1)
    expect(first[0]).toMatchObject({ severity: 'warning', message: expect.stringContaining('could not be loaded') })
    expect(second).toEqual([])
    expect(attempts).toBe(2)
  })

  it('reports a failed load only for the resource whose load failed and still validates the others', async () => {
    const failingConfigMap: ValidatorLoader = (key) => (key === 'v1/ConfigMap' ? Promise.reject(new Error('offline')) : loadCompiled(key))
    const source = `${deployment.replace('replicas: 2', 'replicas: "two"')}---\n${configMap}`

    const diagnostics = await validateManifestSchemas(source, 'mixed.yaml', failingConfigMap)

    expect(diagnostics.some((diagnostic) => diagnostic.severity === 'error' && diagnostic.path === 'spec.replicas')).toBe(true)
    const unavailable = diagnostics.filter((diagnostic) => diagnostic.message.includes('could not be loaded'))
    expect(unavailable).toHaveLength(1)
    expect(unavailable[0]).toMatchObject({ severity: 'warning', document: 1, message: expect.stringContaining('v1 ConfigMap') })
  })
})

describe('YAML formatting', () => {
  it('formats YAML locally while preserving comments and documents', () => {
    const formatted = formatManifest('# retained\napiVersion: v1\nkind: Pod\nmetadata:\n    name: web\n---\napiVersion: v1\nkind: Service\nmetadata:\n    name: web\n')
    expect(formatted).toContain('# retained')
    expect(formatted).toContain('metadata:\n  name: web')
    expect(formatted).toContain('---\n')
  })

  it('does not replace invalid YAML', () => {
    expect(() => formatManifest('kind: Pod\nmetadata: [')).toThrow(/invalid YAML/i)
  })
})
