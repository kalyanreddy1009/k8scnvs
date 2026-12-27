// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { getKindModule, kindRegistry } from './registry'
import { validateManifestSchemas } from '../schema/schema'
import { fleetKinds } from './kinds/platform/fleet'
import { argocdKinds } from './kinds/platform/argocd'
import { clusterApiKinds } from './kinds/platform/clusterApi'
import { fluxKinds } from './kinds/platform/flux'
import { prometheusKinds } from './kinds/platform/prometheus'
import { istioKinds } from './kinds/platform/istio'
import { addonKinds } from './kinds/platform/addons'

const required = [
  'apps/Deployment', 'apps/ReplicaSet', 'apps/StatefulSet', 'apps/DaemonSet', 'batch/Job', 'batch/CronJob',
  '/Pod', '/Service', '/ConfigMap', '/Secret', '/ResourceQuota', '/LimitRange', '/PersistentVolume',
  '/PersistentVolumeClaim', '/ServiceAccount', '/Namespace', '/Node',
  'networking.k8s.io/Ingress', 'networking.k8s.io/NetworkPolicy', 'discovery.k8s.io/EndpointSlice',
  'storage.k8s.io/StorageClass', 'storage.k8s.io/VolumeAttachment',
  'rbac.authorization.k8s.io/Role', 'rbac.authorization.k8s.io/RoleBinding',
  'rbac.authorization.k8s.io/ClusterRole', 'rbac.authorization.k8s.io/ClusterRoleBinding',
  'autoscaling/HorizontalPodAutoscaler', 'policy/PodDisruptionBudget', 'scheduling.k8s.io/PriorityClass',
  'apiextensions.k8s.io/CustomResourceDefinition', 'node.k8s.io/RuntimeClass',
  'gateway.networking.k8s.io/Gateway', 'gateway.networking.k8s.io/HTTPRoute',
  'gateway.networking.k8s.io/GRPCRoute', 'gateway.networking.k8s.io/TCPRoute',
  'gateway.networking.k8s.io/TLSRoute', 'gateway.networking.k8s.io/UDPRoute',
  'gateway.networking.k8s.io/ReferenceGrant',
]

const platform = [fleetKinds, argocdKinds, clusterApiKinds, fluxKinds, prometheusKinds, istioKinds, addonKinds].flat()

describe('kind registry', () => {
  it.each(required)('has a kind module with summary, references, and explanation for %s', (key) => {
    const [group, kind] = key.split('/')
    const apiVersion = group ? `${group}/v1` : 'v1'
    const module = getKindModule(apiVersion, kind!)
    expect(module, key).toBeDefined()
    expect(module?.summary.length).toBeGreaterThan(0)
    expect(module?.explanation.length).toBeGreaterThan(0)
    expect(typeof module?.references).toBe('function')
  })

  it('does not borrow a core module for a same-kind other-group resource', () => {
    expect(getKindModule('serving.knative.dev/v1', 'Service')).toBeUndefined()
    expect(getKindModule('example.com/v1', 'Widget')).toBeUndefined()
  })

  it('maps every required built-in kind to its schema, with explicit exceptions', () => {
    const noSchema = new Set([
      'apiextensions.k8s.io/CustomResourceDefinition',
      'gateway.networking.k8s.io/Gateway', 'gateway.networking.k8s.io/HTTPRoute',
      'gateway.networking.k8s.io/GRPCRoute', 'gateway.networking.k8s.io/TCPRoute',
      'gateway.networking.k8s.io/TLSRoute', 'gateway.networking.k8s.io/UDPRoute',
      'gateway.networking.k8s.io/ReferenceGrant',
    ])
    for (const key of required) {
      const [group, kind] = key.split('/')
      const module = getKindModule(group ? `${group}/v1` : 'v1', kind!)
      if (noSchema.has(key)) expect(module?.schema, key).toBeUndefined()
      else expect(module?.schema, key).toMatch(/\.json$/)
    }
    // A kind registered twice would take the place of another without a word.
    expect(kindRegistry.size).toBe(required.length + platform.length)
  })

  it.each(platform)('explains %s and says that its fields are not checked', (key, module) => {
    expect(kindRegistry.get(key)).toBe(module)
    expect(module.schema).toBeUndefined()
    expect(module.summary.length).toBeGreaterThan(0)
    expect(module.explanation).toMatch(/does not check its fields/)
  })
})

describe('expanded schema validation', () => {
  it.each([
    ['StatefulSet', `apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: db
spec:
  serviceName: db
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
          image: postgres:17
`],
    ['HorizontalPodAutoscaler', `apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: web
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: web
  maxReplicas: 5
`],
    ['NetworkPolicy', `apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: default-deny
spec:
  podSelector: {}
`],
    ['RoleBinding', `apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata:
  name: read-config
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: Role
  name: read-config
`],
  ])('accepts a valid %s with its bundled schema', async (_kind, source) => {
    await expect(validateManifestSchemas(source)).resolves.toEqual([])
  })

  it('reports schema unavailable for CRDs and Gateway resources', async () => {
    const crd = await validateManifestSchemas('apiVersion: apiextensions.k8s.io/v1\nkind: CustomResourceDefinition\nmetadata:\n  name: widgets.example.com\n')
    const gateway = await validateManifestSchemas('apiVersion: gateway.networking.k8s.io/v1\nkind: Gateway\nmetadata:\n  name: public\n')
    expect(crd[0]?.message).toContain('schema unavailable')
    expect(gateway[0]?.message).toContain('schema unavailable')
  })
})
