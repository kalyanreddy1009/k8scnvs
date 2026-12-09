// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { analyzeManifest } from './index'
import { simulateNetworking } from './networkSimulation'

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
---
apiVersion: v1
kind: Service
metadata:
  name: web
spec:
  selector:
    app: web
  ports:
    - port: 80
      targetPort: http
      protocol: TCP
---
apiVersion: discovery.k8s.io/v1
kind: EndpointSlice
metadata:
  name: web-slice
  labels:
    kubernetes.io/service-name: web
addressType: IPv4
endpoints:
  - addresses:
      - 10.0.0.8
    conditions:
      ready: true
`

describe('pure networking simulation', () => {
  it('traces an Ingress to selected Pods with actual port evidence', () => {
    const input = analyzeManifest(`${workload}---
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: web
spec:
  rules:
    - host: example.test
      http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: web
                port:
                  number: 80
`)
    const result = simulateNetworking(input, 'networking.k8s.io/Ingress/default/web')
    expect(result.label).toBe('Simulated')
    expect(result.summary).toContain('1 intended request path')
    expect(result.steps.map((step) => step.title)).toEqual(expect.arrayContaining(['Entry point', 'Service backend', 'EndpointSlice', 'Pod selection', 'Ports and protocol']))
    expect(result.steps.find((step) => step.title === 'Ports and protocol')?.evidence.join(' ')).toContain('80')
    expect(result.steps.find((step) => step.title === 'Ports and protocol')?.evidence.join(' ')).toContain('http')
    expect(result.steps.find((step) => step.title === 'Ports and protocol')?.evidence.join(' ')).toContain('TCP')
    expect(result.steps.some((step) => step.status === 'unknown')).toBe(true)
  })

  it('supports Gateway and HTTPRoute backend references', () => {
    const input = analyzeManifest(`${workload}---
apiVersion: gateway.networking.k8s.io/v1
kind: Gateway
metadata:
  name: main
spec:
  gatewayClassName: example
  listeners:
    - name: http
      port: 80
      protocol: HTTP
---
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata:
  name: web
spec:
  parentRefs:
    - name: main
  rules:
    - backendRefs:
        - name: web
          port: 80
`)
    const result = simulateNetworking(input, 'gateway.networking.k8s.io/HTTPRoute/default/web')
    expect(result.summary).toContain('1 intended request path')
    expect(result.steps.find((step) => step.title === 'Entry point')?.evidence.join(' ')).toContain('HTTPRoute')
  })

  it('follows Service selection through a PodGroup to its members', () => {
    const grouped = workload.replace('replicas: 1', 'replicas: 11')
    const input = analyzeManifest(`${grouped}---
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
`)
    const result = simulateNetworking(input, 'networking.k8s.io/Ingress/default/web')
    expect(result.steps.find((step) => step.id === 'pods')?.status).toBe('expected')
    expect(result.steps.find((step) => step.id === 'pods')?.evidence).toHaveLength(11)
    expect(result.summary).toContain('11 intended request paths')
  })

  it('reports a missing backend and missing EndpointSlice without inventing traffic', () => {
    const input = analyzeManifest(`${workload.replace('kubernetes.io/service-name: web', 'kubernetes.io/service-name: other')}---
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
                name: missing
                port:
                  number: 80
`)
    const result = simulateNetworking(input, 'networking.k8s.io/Ingress/default/web')
    expect(result.summary).toContain('blocked')
    expect(JSON.stringify(result)).toContain('not found in this project')
    expect(result.steps.some((step) => step.title === 'Service backend' && step.status === 'blocked')).toBe(true)
    expect(result.steps.some((step) => step.title === 'EndpointSlice' && step.status === 'blocked')).toBe(true)
    expect(result.steps.some((step) => step.status === 'unknown')).toBe(true)
  })
})
