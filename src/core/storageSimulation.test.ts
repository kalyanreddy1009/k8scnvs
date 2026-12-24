// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { analyzeManifest } from './index'
import { simulateStorage } from './storageSimulation'

const source = `apiVersion: storage.k8s.io/v1
kind: StorageClass
metadata:
  name: fast
provisioner: csi.example.test
---
apiVersion: v1
kind: PersistentVolume
metadata:
  name: pv-data
spec:
  storageClassName: fast
  capacity:
    storage: 5Gi
  accessModes:
    - ReadWriteOnce
  claimRef:
    name: data
    namespace: default
  persistentVolumeReclaimPolicy: Retain
  hostPath:
    path: /data
---
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: data
spec:
  volumeName: pv-data
  storageClassName: fast
  accessModes:
    - ReadWriteOnce
  resources:
    requests:
      storage: 1Gi
---
apiVersion: v1
kind: Pod
metadata:
  name: app
spec:
  containers:
    - name: app
      image: nginx:1.27
      volumeMounts:
        - name: data
          mountPath: /var/lib/data
  volumes:
    - name: data
      persistentVolumeClaim:
        claimName: data
`

describe('pure storage simulation', () => {
  it('explains actual claim, class, access, and mount references with runtime unknowns', () => {
    const input = analyzeManifest(source)
    const before = JSON.stringify(input)
    const result = simulateStorage(input, '/PersistentVolumeClaim/default/data')

    expect(result.label).toBe('Simulated')
    expect(result.summary).toContain('declared binding intent matches PersistentVolume "pv-data"')
    expect(result.steps.find((step) => step.title === 'Claim binding')?.evidence.join(' ')).toContain('pv-data')
    expect(result.steps.find((step) => step.title === 'StorageClass')?.evidence.join(' ')).toContain('csi.example.test')
    expect(result.steps.find((step) => step.title === 'Access and mounting')?.evidence.join(' ')).toContain('ReadWriteOnce')
    expect(result.steps.find((step) => step.title === 'Access and mounting')?.evidence.join(' ')).toContain('/var/lib/data')
    expect(result.steps.some((step) => step.status === 'unknown')).toBe(true)
    expect(JSON.stringify(input)).toBe(before)
    expect(result.graph.nodes.every((node) => node.provenance === 'simulated')).toBe(true)
  })

  it('treats an ordinary claim as provisioned by the cluster and finds mounts inside a Deployment', () => {
    const result = simulateStorage(analyzeManifest(`apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: data
spec:
  accessModes: [ReadWriteOnce]
  resources: {requests: {storage: 1Gi}}
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  selector: {matchLabels: {app: web}}
  template:
    metadata: {labels: {app: web}}
    spec:
      containers:
        - name: app
          image: nginx:1.27
          volumeMounts: [{name: data, mountPath: /data}]
      volumes:
        - name: data
          persistentVolumeClaim: {claimName: data}
`), '/PersistentVolumeClaim/default/data')
    expect(result.summary).not.toContain('blocked')
    expect(result.summary).toContain('left to the cluster')
    expect(result.steps.find((step) => step.id === 'mounts')?.evidence).toContain('Deployment "default/web" mounts volume "data" at /data')
  })

  it.each([
    ['names a class the cluster may provide', 'storageClassName: gp3', 'left to the cluster'],
    ['turns dynamic provisioning off', 'storageClassName: ""', 'existing volume'],
  ])('leaves a claim that %s unknown', (_, field, text) => {
    const result = simulateStorage(analyzeManifest(`apiVersion: v1\nkind: PersistentVolumeClaim\nmetadata: {name: data}\nspec:\n  ${field}\n  accessModes: [ReadWriteOnce]\n`))
    expect(result.steps.every((step) => step.status !== 'blocked')).toBe(true)
    expect(result.summary).toContain(text)
  })

  it('accepts a volume that does not name its claim yet', () => {
    const result = simulateStorage(analyzeManifest(source.replace('  claimRef:\n    name: data\n    namespace: default\n', '')))
    expect(result.steps.find((step) => step.id === 'binding')?.status).toBe('expected')
    expect(JSON.stringify(result.steps)).not.toContain('different claim')
  })

  it.each([
    ['class', 'storageClassName: fast\n  accessModes:\n    - ReadWriteOnce\n  resources', 'storageClassName: ""\n  accessModes:\n    - ReadWriteOnce\n  resources'],
    ['access mode', 'accessModes:\n    - ReadWriteOnce\n  resources', 'accessModes:\n    - ReadWriteMany\n  resources'],
  ])('blocks a claim whose %s can never match its volume', (word, find, replacement) => {
    expect(source).toContain(find)
    const reserved = source.replace(find, replacement)
    // Kubernetes binds a volume already reserved for the claim without comparing the two.
    expect(simulateStorage(analyzeManifest(reserved)).steps.find((step) => step.id === 'binding')?.status).toBe('expected')

    const free = reserved.replace('  claimRef:\n    name: data\n    namespace: default\n', '')
    const result = simulateStorage(analyzeManifest(free))
    const binding = result.steps.find((step) => step.id === 'binding')
    expect(binding?.status).toBe('blocked')
    expect(binding?.explanation).toContain(word)
    expect(result.summary).toContain('blocked')
  })

  it('does not call a project without claims blocked', () => {
    expect(simulateStorage(analyzeManifest('apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: a\n')).summary).toContain('has no PersistentVolumeClaim')
  })

  it('reports missing claim and StorageClass targets without inventing binding', () => {
    const missing = source.replace('volumeName: pv-data', 'volumeName: missing').replace('storageClassName: fast\n  accessModes:\n    - ReadWriteOnce\n  resources:', 'storageClassName: missing\n  accessModes:\n    - ReadWriteOnce\n  resources:')
    const result = simulateStorage(analyzeManifest(missing), '/PersistentVolumeClaim/default/data')
    expect(result.summary).toContain('blocked')
    expect(result.steps.find((step) => step.title === 'Claim binding')?.status).toBe('blocked')
    expect(result.steps.find((step) => step.title === 'StorageClass')?.status).toBe('unknown')
    expect(JSON.stringify(result)).toContain('not found in this project')
  })
})
