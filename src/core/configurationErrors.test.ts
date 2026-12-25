// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { analyzeManifest } from './index'
import { simulateConfigurationErrors } from './configurationErrors'

const secret = 'configuration-error-secret'

const workload = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  replicas: 1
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
          ports:
            - name: http
              containerPort: 8080
`

describe('pure configuration-error scenarios', () => {
  it('explains wrong selectors and unresolved Service targetPorts from actual fields', () => {
    const result = simulateConfigurationErrors(analyzeManifest(`${workload}---
apiVersion: v1
kind: Service
metadata:
  name: web
spec:
  selector:
    app: web
  ports:
    - port: 80
      targetPort: missing
---
apiVersion: v1
kind: Service
metadata:
  name: disconnected
spec:
  selector:
    app: missing
  ports:
    - port: 80
`))

    expect(result.label).toBe('Simulated')
    expect(result.steps.some((step) => step.title === 'Selector mismatch' && step.explanation.includes('disconnected'))).toBe(true)
    expect(result.steps.some((step) => step.title === 'Port resolution' && step.explanation.includes('missing'))).toBe(true)
    expect(result.steps.some((step) => step.explanation.includes('does not prove'))).toBe(true)
  })

  it('covers missing ConfigMaps, Secret keys, wrong namespaces, PVCs, PVs, and StorageClasses without Secret values', () => {
    const input = analyzeManifest(`apiVersion: v1
kind: Pod
metadata:
  name: app
spec:
  containers:
    - name: app
      image: nginx:1.27
      env:
        - name: MODE
          valueFrom:
            configMapKeyRef:
              name: settings
              key: mode
        - name: TOKEN
          valueFrom:
            secretKeyRef:
              name: credentials
              key: token
  volumes:
    - name: data
      persistentVolumeClaim:
        claimName: missing-pvc
---
apiVersion: v1
kind: Secret
metadata:
  name: credentials
stringData:
  other: ${secret}
---
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: data
spec:
  volumeName: missing-pv
  storageClassName: missing-class
  accessModes:
    - ReadWriteOnce
---
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: web
spec:
  rules:
    - http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: web
                port:
                  number: 80
---
apiVersion: v1
kind: Service
metadata:
  name: web
  namespace: other
spec:
  selector:
    app: web
`)
    const before = JSON.stringify(input)
    const result = simulateConfigurationErrors(input)
    const titles = result.steps.map((step) => step.title)

    expect(titles).toEqual(expect.arrayContaining(['Missing ConfigMap', 'Missing Secret key', 'Wrong namespace', 'Missing PersistentVolumeClaim', 'Missing PersistentVolume', 'Missing StorageClass']))
    expect(result.steps.some((step) => step.explanation.includes('not found in this project'))).toBe(true)
    expect(result.steps.every((step) => step.status !== 'expected')).toBe(true)
    expect(JSON.stringify(result)).not.toContain(secret)
    expect(JSON.stringify(input)).toBe(before)
  })

  it('finds a missing key in the Pod template of a CronJob', () => {
    const result = simulateConfigurationErrors(analyzeManifest(`apiVersion: batch/v1
kind: CronJob
metadata:
  name: report
spec:
  schedule: "0 6 * * *"
  jobTemplate:
    spec:
      template:
        spec:
          restartPolicy: Never
          containers:
            - name: app
              image: busybox:1.36
              env:
                - name: MODE
                  valueFrom:
                    configMapKeyRef:
                      name: settings
                      key: missing
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: settings
data:
  mode: daily
`))
    expect(result.steps.find(({ title }) => title === 'Missing ConfigMap key')?.explanation).toContain('key "missing" in ConfigMap "settings"')
  })

  it('covers invalid container ports, resource-request gaps, and image-pull uncertainty', () => {
    const result = simulateConfigurationErrors(analyzeManifest(`apiVersion: v1
kind: Pod
metadata:
  name: app
spec:
  containers:
    - name: app
      image: registry.example.test/private/app:bad-tag
      ports:
        - containerPort: 0
`))
    expect(result.steps.some((step) => step.title === 'Container port' && step.status === 'blocked')).toBe(true)
    expect(result.steps.some((step) => step.title === 'Resource requests' && step.status === 'unknown')).toBe(true)
    expect(result.steps.some((step) => step.title === 'Image pull uncertainty' && step.status === 'unknown')).toBe(true)
    expect(result.steps.some((step) => step.explanation.includes('ImagePullBackOff'))).toBe(true)
  })
})
