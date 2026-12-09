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

  it('reports missing claim and StorageClass targets without inventing binding', () => {
    const missing = source.replace('volumeName: pv-data', 'volumeName: missing').replace('storageClassName: fast\n  accessModes:\n    - ReadWriteOnce\n  resources:', 'storageClassName: missing\n  accessModes:\n    - ReadWriteOnce\n  resources:')
    const result = simulateStorage(analyzeManifest(missing), '/PersistentVolumeClaim/default/data')
    expect(result.summary).toContain('blocked')
    expect(result.steps.find((step) => step.title === 'Claim binding')?.status).toBe('blocked')
    expect(result.steps.find((step) => step.title === 'StorageClass')?.status).toBe('blocked')
    expect(JSON.stringify(result)).toContain('not found in this project')
  })
})
