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

    const fromGateway = simulateNetworking(input, 'gateway.networking.k8s.io/Gateway/default/main')
    expect(fromGateway.summary).toContain('1 intended request path from Gateway "main"')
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

  it('does not call an ordinary Service blocked, because Kubernetes creates its EndpointSlices', () => {
    const withoutSlice = workload.slice(0, workload.indexOf('---\napiVersion: discovery.k8s.io/v1'))
    const result = simulateNetworking(analyzeManifest(withoutSlice), '/Service/default/web')
    const endpoints = result.steps.find((step) => step.id === 'endpoints')
    expect(endpoints?.status).toBe('expected')
    expect(endpoints?.explanation).toContain('creates EndpointSlices')
    expect(result.steps.every((step) => step.status !== 'blocked')).toBe(true)
    expect(result.summary).toContain('1 intended request path')
  })

  it('still reports a Service whose selector matches no Pod as blocked', () => {
    const withoutSlice = workload.slice(0, workload.indexOf('---\napiVersion: discovery.k8s.io/v1'))
    const broken = withoutSlice.replace('spec:\n  selector:\n    app: web\n  ports', 'spec:\n  selector:\n    app: other\n  ports')
    const result = simulateNetworking(analyzeManifest(broken), '/Service/default/web')
    expect(result.steps.find((step) => step.id === 'pods')?.status).toBe('blocked')
    expect(result.steps.find((step) => step.id === 'endpoints')?.status).toBe('blocked')
    expect(result.summary).toContain('blocked')
  })

  const ingressTo = (...names: string[]) => `---
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata: {name: web}
spec:
  rules:
    - http:
        paths:
${names.map((name) => `          - {path: /${name}, pathType: Prefix, backend: {service: {name: ${name}, port: {number: 80}}}}\n`).join('')}`
  const service = (name: string, spec: string) => `---\napiVersion: v1\nkind: Service\nmetadata: {name: ${name}}\nspec: ${spec}\n`
  const ingressId = 'networking.k8s.io/Ingress/default/web'

  it.each([
    ['selects no Pod', service('typo', '{selector: {app: wrong}, ports: [{port: 80}]}')],
    ['does not exist', ''],
  ])('blocks the path when one of two backends %s', (_, second) => {
    const result = simulateNetworking(analyzeManifest(workload + second + ingressTo('web', 'typo')), ingressId)
    expect(result.summary).toContain('blocked')
    expect(result.steps.filter((step) => step.status === 'blocked').map((step) => step.explanation).join(' ')).toContain('typo')
  })

  it.each([
    ['an ExternalName Service', '{type: ExternalName, externalName: db.example.test}', 'DNS name'],
    ['a Service without a selector', '{ports: [{port: 80}]}', 'managed separately'],
  ])('leaves the destination of %s unknown instead of blocked', (_, spec, reason) => {
    const result = simulateNetworking(analyzeManifest(service('db', spec)), '/Service/default/db')
    expect(result.steps.every((step) => step.status !== 'blocked')).toBe(true)
    expect(result.steps.find((step) => step.id === 'endpoints')?.explanation).toContain(reason)
    expect(result.summary).toContain('unknown')
  })

  const agent = `apiVersion: apps/v1
kind: DaemonSet
metadata: {name: agent}
spec:
  selector: {matchLabels: {app: agent}}
  template:
    metadata: {labels: {app: agent}}
    spec: {containers: [{name: agent, image: "agent:1"}]}
`

  it('leaves a Service for a DaemonSet unknown when the project declares no Nodes', () => {
    const input = analyzeManifest(agent + service('agent', '{selector: {app: agent}, ports: [{port: 80}]}'))
    const result = simulateNetworking(input, '/Service/default/agent')
    expect(result.steps.every((step) => step.status !== 'blocked')).toBe(true)
    expect(result.steps.find((step) => step.id === 'pods')?.explanation).toContain('one Pod on each eligible Node')
    const diagnostic = input.diagnostics.find((item) => item.id.startsWith('service-daemonset-'))
    expect(diagnostic?.severity).toBe('info')
    expect(input.diagnostics.some((item) => item.id.startsWith('service-no-matching-pods-'))).toBe(false)
  })

  it('still warns when the declared Nodes cannot run the DaemonSet', () => {
    const node = '---\napiVersion: v1\nkind: Node\nmetadata: {name: a}\nspec: {taints: [{key: x, value: y, effect: NoSchedule}]}\n'
    const input = analyzeManifest(agent + service('agent', '{selector: {app: agent}, ports: [{port: 80}]}') + node)
    expect(input.diagnostics.some((item) => item.id.startsWith('service-no-matching-pods-'))).toBe(true)
  })

  it.each([
    ['number', '{number: 8080}', '8080'],
    ['name', '{name: admin}', 'admin'],
  ])('blocks a backend port %s the Service does not expose', (_, port, shown) => {
    const input = analyzeManifest(workload + ingressTo('web').replace('{number: 80}', port))
    const result = simulateNetworking(input, ingressId)
    const step = result.steps.find((candidate) => candidate.id === 'ports')
    expect(step?.status).toBe('blocked')
    expect(step?.explanation).toContain(shown)
    expect(result.summary).toContain('blocked')
  })

  it.each([
    ['next to a Service', ', {name: web, port: 80}', '1 intended request path'],
    ['alone', '', 'remains unknown'],
  ])('does not mistake another kind of backend %s for a missing Service', (_, extra, summary) => {
    const input = analyzeManifest(`${workload}---
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata: {name: web}
spec:
  rules:
    - backendRefs: [{group: multicluster.x-k8s.io, kind: ServiceImport, name: remote, port: 80}${extra}]
`)
    expect(input.diagnostics.filter((item) => item.id.startsWith('unresolved-'))).toEqual([])
    const result = simulateNetworking(input, 'gateway.networking.k8s.io/HTTPRoute/default/web')
    expect(result.steps.every((step) => step.status !== 'blocked')).toBe(true)
    expect(result.summary).toContain(summary)
    expect(JSON.stringify(result.steps)).toContain('ServiceImport')
  })

  it('does not call a project without Services blocked', () => {
    expect(simulateNetworking(analyzeManifest('apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: a\n')).summary).toContain('has no Ingress, Gateway, Route, or Service')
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
