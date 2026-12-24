// SPDX-License-Identifier: AGPL-3.0-only
import type { AnalysisResult } from '../core'
import type { LessonDefinition } from './types'
import { nodesOf, noUnresolved } from './lessonHelpers'

function rawIncludes(analysis: AnalysisResult, kind: string, fragment: string): boolean {
  return analysis.resources.some((resource) => resource.kind === kind && JSON.stringify(resource.raw).includes(fragment))
}

const stableAndCanary = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: shop-stable
spec:
  replicas: 1
  selector:
    matchLabels:
      app: shop-stable
  template:
    metadata:
      labels:
        app: shop-stable
    spec:
      containers:
        - name: app
          image: nginx:1.27
          ports:
            - containerPort: 8080
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: shop-canary
spec:
  replicas: 1
  selector:
    matchLabels:
      app: shop-canary
  template:
    metadata:
      labels:
        app: shop-canary
    spec:
      containers:
        - name: app
          image: nginx:1.28
          ports:
            - containerPort: 8080
---
apiVersion: v1
kind: Service
metadata:
  name: shop-stable
spec:
  selector:
    app: shop-stable
  ports:
    - port: 80
      targetPort: 8080
---
apiVersion: v1
kind: Service
metadata:
  name: shop-canary
spec:
  selector:
    app: shop-canary
  ports:
    - port: 80
      targetPort: 8080
---
apiVersion: discovery.k8s.io/v1
kind: EndpointSlice
metadata:
  name: stable-slice
  labels:
    kubernetes.io/service-name: shop-stable
addressType: IPv4
endpoints:
  - addresses: [10.0.0.1]
---
apiVersion: discovery.k8s.io/v1
kind: EndpointSlice
metadata:
  name: canary-slice
  labels:
    kubernetes.io/service-name: shop-canary
addressType: IPv4
endpoints:
  - addresses: [10.0.0.2]
`

const gatewayAndRoute = `apiVersion: gateway.networking.k8s.io/v1
kind: Gateway
metadata:
  name: main
spec:
  gatewayClassName: lesson
  listeners:
    - name: http
      protocol: HTTP
      port: 80
---
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata:
  name: shop
spec:
  parentRefs:
    - name: main
  rules:
    - backendRefs:
        - group: ""
          kind: Service
          name: shop-stable
          port: 80
          weight: 80
        - group: ""
          kind: Service
          name: shop-canary
          port: 80
          weight: 20
`

const desiredSnapshot = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  replicas: 3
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
---
apiVersion: v1
kind: Service
metadata:
  name: web
spec:
  selector:
    app: web
`

const eastSource = `apiVersion: apps/v1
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
---
apiVersion: v1
kind: Service
metadata:
  name: web
spec:
  selector:
    app: web
---
apiVersion: example.com/v1
kind: ExportIntent
metadata:
  name: export-intent
spec:
  enabled: "false"
`

const westSource = `apiVersion: apps/v1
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
          image: nginx:1.28
---
apiVersion: v1
kind: Service
metadata:
  name: web
spec:
  selector:
    app: web
`

export const advancedLessons: LessonDefinition[] = [
  {
    id: 'gateway-api', title: 'Gateway API', level: 'advanced', summary: 'Listeners, routes, weighted backends, and permission boundaries.',
    concept: ['Gateway listeners accept configuration while Routes attach parents and Service backends.', 'Parent and backend resolution does not prove controller acceptance or live routing.'],
    source: `${stableAndCanary}---\n${gatewayAndRoute}`, viewMode: 'network',
    resourceNotes: { Gateway: 'The parent declares an HTTP listener.', HTTPRoute: 'Rules contain weighted Service backends.', Service: 'Stable and canary Services are real backends.', Deployment: 'Each backend selects its own expected Pod.', EndpointSlice: 'Slices link to their Service by label.' },
    flow: ['Resolve HTTPRoute parentRefs to Gateway.', 'Resolve every rules backendRef and weight.', 'Explain intended weighted routing while controller state stays unknown.'],
    experiment: { instruction: 'Shift the declared weights to 50/50 and inspect both backends.', find: 'weight: 80\n        - group: ""\n          kind: Service\n          name: shop-canary\n          port: 80\n          weight: 20', replacement: 'weight: 50\n        - group: ""\n          kind: Service\n          name: shop-canary\n          port: 80\n          weight: 50' },
    check: { question: 'What proves a Gateway route is live?', options: [{ id: 'unknown', text: 'Controller acceptance and live routing evidence, not YAML alone' }, { id: 'yaml', text: 'The Route manifest alone' }], answerId: 'unknown', explanation: 'Static references explain intent, not listener programming or traffic.' },
    challenge: { instruction: 'Set stable=90 and canary=10 with both backends resolved.', find: 'weight: 50\n        - group: ""\n          kind: Service\n          name: shop-canary\n          port: 80\n          weight: 50', replacement: 'weight: 90\n        - group: ""\n          kind: Service\n          name: shop-canary\n          port: 80\n          weight: 10', success: ({ analysis }) => noUnresolved(analysis) && rawIncludes(analysis, 'HTTPRoute', 'weight":90') && rawIncludes(analysis, 'HTTPRoute', 'weight":10') },
  },
  {
    id: 'operators-crds', title: 'Operators and CRDs', level: 'advanced', summary: 'Custom resource boundaries and reconciliation models.',
    concept: ['A CRD defines group, kind, scope, and schema; a custom resource is an instance.', 'An operator watches and reconciles, but a CR alone executes nothing and creates no children.'],
    source: `apiVersion: apiextensions.k8s.io/v1
kind: CustomResourceDefinition
metadata:
  name: widgets.example.com
spec:
  group: example.com
  scope: Namespaced
  names:
    plural: widgets
    singular: widget
    kind: Widget
  versions:
    - name: v1
      served: true
      storage: true
      schema:
        openAPIV3Schema:
          type: object
---
apiVersion: example.com/v1
kind: Widget
metadata:
  name: sample-widget
spec:
  replicas: 1
---
apiVersion: other.example/v1
kind: Widget
metadata:
  name: other-widget
spec:
  replicas: 1
`, viewMode: 'application',
    resourceNotes: { CustomResourceDefinition: 'Only example.com/Widget belongs to this CRD.', Widget: 'One matching and one other-group custom resource demonstrate the boundary.' },
    flow: ['Read CRD group and kind.', 'Link only matching custom resources.', 'Explain watch → compare → reconcile without fabricating children.'],
    experiment: { instruction: 'Change the custom resource desired replicas to 2.', find: 'name: sample-widget\nspec:\n  replicas: 1', replacement: 'name: sample-widget\nspec:\n  replicas: 2' },
    check: { question: 'What does a custom resource do by itself?', options: [{ id: 'data', text: 'It stores desired configuration; a controller must act' }, { id: 'controller', text: 'It always reconciles itself' }], answerId: 'data', explanation: 'A CR is data until an operator or controller reconciles it.' },
    challenge: { instruction: 'Set three desired replicas while retaining exactly one CRD link.', find: 'name: sample-widget\nspec:\n  replicas: 2', replacement: 'name: sample-widget\nspec:\n  replicas: 3', success: ({ analysis }) => rawIncludes(analysis, 'Widget', 'replicas":3') && analysis.graph.edges.filter((edge) => edge.type === 'inferred').length === 1 },
  },
  {
    id: 'service-meshes', title: 'Service meshes', level: 'advanced', summary: 'Sidecars, weighted intent, and telemetry boundaries.',
    concept: ['A mesh data plane can route sidecar-to-sidecar traffic while a control plane distributes policy.', 'Canary weights are desired intent; request rates, mTLS, and telemetry require live evidence.'],
    source: `${stableAndCanary}---\n${gatewayAndRoute}`, viewMode: 'network',
    resourceNotes: { Gateway: 'The parent provides a routing attachment point.', HTTPRoute: 'Weights model canary intent only.', Service: 'Stable and canary backends are independently selected.', Deployment: 'Each workload has its own container and labels.', EndpointSlice: 'Declared slices complete the lesson path.' },
    flow: ['Declare stable and canary backends.', 'Apply a simulated weight change to intended routing.', 'Keep real request distribution and telemetry unknown.'],
    experiment: { instruction: 'Change canary intent to 50/50 without inventing traffic.', find: 'weight: 80\n        - group: ""\n          kind: Service\n          name: shop-canary\n          port: 80\n          weight: 20', replacement: 'weight: 50\n        - group: ""\n          kind: Service\n          name: shop-canary\n          port: 80\n          weight: 50' },
    check: { question: 'What does 10 percent canary weight prove?', options: [{ id: 'intent', text: 'Only the declared routing intention' }, { id: 'traffic', text: 'Exactly 10 percent of live requests' }], answerId: 'intent', explanation: 'Observed distribution requires mesh and telemetry evidence.' },
    challenge: { instruction: 'Restore an 80/20 weighted intent and verify the complete static path.', find: 'weight: 50\n        - group: ""\n          kind: Service\n          name: shop-canary\n          port: 80\n          weight: 50', replacement: 'weight: 80\n        - group: ""\n          kind: Service\n          name: shop-canary\n          port: 80\n          weight: 20', success: ({ analysis }) => noUnresolved(analysis) && rawIncludes(analysis, 'HTTPRoute', 'weight":80') && rawIncludes(analysis, 'HTTPRoute', 'weight":20') },
  },
  {
    id: 'scheduling-internals', title: 'Scheduling internals', level: 'advanced', summary: 'Filtering, requests, scoring, and binding uncertainty.',
    concept: ['Filtering removes ineligible Nodes using selectors, affinity, taints, and requests.', 'Scoring and binding require live capacity and scheduler logic; an eligible candidate is not a selected Node.'],
    source: `apiVersion: v1
kind: Node
metadata:
  name: node-linux
  labels:
    kubernetes.io/os: linux
status:
  allocatable:
    cpu: "2"
    memory: 2Gi
---
apiVersion: v1
kind: Node
metadata:
  name: node-windows
  labels:
    kubernetes.io/os: windows
spec:
  taints:
    - key: os
      value: windows
      effect: NoSchedule
status:
  allocatable:
    cpu: "2"
    memory: 2Gi
---
apiVersion: v1
kind: Pod
metadata:
  name: app
spec:
  nodeSelector:
    kubernetes.io/os: linux
  containers:
    - name: app
      image: nginx:1.27
      resources:
        requests:
          cpu: 250m
          memory: 128Mi
`, viewMode: 'cluster',
    resourceNotes: { Node: 'Linux and Windows Nodes provide filtering evidence.', Pod: 'The selector and requests are actual scheduling inputs.' },
    flow: ['Filter candidate Nodes using real static rules.', 'Read requests without assuming free capacity.', 'Leave scoring, binding, and preemption unknown.'],
    experiment: { instruction: 'Change the required OS to Windows and inspect the candidates.', find: 'nodeSelector:\n    kubernetes.io/os: linux', replacement: 'nodeSelector:\n    kubernetes.io/os: windows' },
    check: { question: 'What follows an eligible Node result?', options: [{ id: 'unknown', text: 'Scoring and binding remain unknown without scheduler state' }, { id: 'selected', text: 'That Node is definitely selected' }], answerId: 'unknown', explanation: 'Filtering is only one scheduling phase.' },
    challenge: { instruction: 'Restore Linux eligibility with CPU and memory requests intact.', find: 'nodeSelector:\n    kubernetes.io/os: windows', replacement: 'nodeSelector:\n    kubernetes.io/os: linux', success: ({ analysis }) => rawIncludes(analysis, 'Pod', 'kubernetes.io/os":"linux') && rawIncludes(analysis, 'Pod', 'cpu":"250m') && rawIncludes(analysis, 'Pod', 'memory":"128Mi') },
  },
  {
    id: 'controller-reconciliation', title: 'Controller reconciliation', level: 'advanced', summary: 'Desired state, simulated differences, and idempotent repair.',
    concept: ['Controllers repeatedly compare desired and current inputs before taking idempotent actions.', 'The lesson uses expected and simulated state, never a hidden watch or real API write.'],
    source: `apiVersion: apps/v1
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
`, viewMode: 'workload',
    resourceNotes: { Deployment: 'Desired replicas drive the reconciliation model.', ReplicaSet: 'The expected controller maintains Pods.', Pod: 'A simulated failed Pod can be replaced without a real event.' },
    flow: ['Read desired replicas.', 'Compare a simulated unavailable Pod with desired state.', 'Explain expected replacement and requeue without claiming an actual controller action.'],
    experiment: { instruction: 'Scale desired state to 1 and inspect the expected deletion diff.', find: 'replicas: 2', replacement: 'replicas: 1' },
    check: { question: 'Why is reconciliation a loop?', options: [{ id: 'loop', text: 'Inputs can change and actions need repeated comparison' }, { id: 'once', text: 'It runs only once at deployment time' }], answerId: 'loop', explanation: 'Controllers continuously compare state and requeue work.' },
    challenge: { instruction: 'Restore desired replicas to 2 and verify the expected workload.', find: 'replicas: 1', replacement: 'replicas: 2', success: ({ analysis }) => nodesOf(analysis, 'Pod').length === 2 && nodesOf(analysis, 'ReplicaSet')[0]?.replicas === 2 },
  },
  {
    id: 'cluster-networking', title: 'Cluster networking', level: 'advanced', summary: 'Ingress, Service, EndpointSlice, Pods, and policy.',
    concept: ['A complete intended path crosses entry, backend, endpoint, and Pod configuration.', 'Each hop needs evidence; CNI, DNS, policy enforcement, and packets are not inferred.'],
    source: `apiVersion: apps/v1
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
---
apiVersion: discovery.k8s.io/v1
kind: EndpointSlice
metadata:
  name: web-slice
  labels:
    kubernetes.io/service-name: web
addressType: IPv4
endpoints:
  - addresses: [10.0.0.8]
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
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: web-access
spec:
  podSelector:
    matchLabels:
      app: web
  policyTypes: [Ingress]
  ingress:
    - ports:
        - protocol: TCP
          port: 8080
`, viewMode: 'network',
    resourceNotes: { Ingress: 'The entry rule names the Service.', Service: 'The selector and targetPort connect to expected Pods.', EndpointSlice: 'The slice links by Service label.', Deployment: 'Expected Pods provide container ports.', NetworkPolicy: 'Declared policy restricts the intended port only.' },
    flow: ['Resolve Ingress backend.', 'Follow Service to EndpointSlice and selected Pods.', 'Explain ports and policy without sending a packet.'],
    experiment: { instruction: 'Break the Ingress Service backend and inspect the blocked path.', find: 'name: web\n                port:\n                  number: 80', replacement: 'name: missing\n                port:\n                  number: 80' },
    check: { question: 'What does a complete YAML path prove?', options: [{ id: 'intent', text: 'Only intended configuration, not real packet flow' }, { id: 'packets', text: 'That DNS and connections work' }], answerId: 'intent', explanation: 'Live networking requires runtime evidence.' },
    challenge: { instruction: 'Restore the backend and verify every intended hop.', find: 'name: missing\n                port:\n                  number: 80', replacement: 'name: web\n                port:\n                  number: 80', success: ({ analysis }) => noUnresolved(analysis) && rawIncludes(analysis, 'Service', 'targetPort":"http"') },
  },
  {
    id: 'storage-architecture', title: 'Storage architecture', level: 'advanced', summary: 'CSI, claims, attachment, mounting, and topology.',
    concept: ['Provisioning, binding, attachment, and mounting are separate storage phases.', 'Classes, claims, volumes, and mounts explain intent while CSI and topology outcomes remain unknown.'],
    source: `apiVersion: storage.k8s.io/v1
kind: StorageClass
metadata:
  name: fast
provisioner: csi.example.test
---
apiVersion: v1
kind: PersistentVolume
metadata:
  name: data-pv
spec:
  storageClassName: fast
  accessModes: [ReadWriteOnce]
  capacity:
    storage: 5Gi
  claimRef:
    name: data
    namespace: default
  hostPath:
    path: /data
---
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: data
spec:
  volumeName: data-pv
  storageClassName: fast
  accessModes: [ReadWriteOnce]
  resources:
    requests:
      storage: 1Gi
---
apiVersion: v1
kind: Node
metadata:
  name: worker
---
apiVersion: storage.k8s.io/v1
kind: VolumeAttachment
metadata:
  name: data-attachment
spec:
  attacher: csi.example.test
  source:
    persistentVolumeName: data-pv
  nodeName: worker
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
          mountPath: /data
  volumes:
    - name: data
      persistentVolumeClaim:
        claimName: data
`, viewMode: 'storage',
    resourceNotes: { StorageClass: 'The class names a CSI provisioner.', PersistentVolume: 'The PV claimRef matches the PVC.', PersistentVolumeClaim: 'The claim requests RWO storage.', Node: 'The attachment names this Node.', VolumeAttachment: 'Attachment references are declared, not live status.', Pod: 'The mount path connects the claim to the workload.' },
    flow: ['Resolve class and claim binding.', 'Inspect VolumeAttachment and Pod mount references.', 'Keep CSI, topology, capacity, and mount outcomes unknown.'],
    experiment: { instruction: 'Break the StorageClass reference and inspect the provisioning consequence.', find: 'volumeName: data-pv\n  storageClassName: fast', replacement: 'volumeName: data-pv\n  storageClassName: missing' },
    check: { question: 'Which phases are distinct?', options: [{ id: 'phases', text: 'Provision, bind, attach, and mount' }, { id: 'single', text: 'Only mount' }], answerId: 'phases', explanation: 'Each storage phase has different actors and evidence.' },
    challenge: { instruction: 'Restore the class and verify claim, attachment, and mount configuration.', find: 'volumeName: data-pv\n  storageClassName: missing', replacement: 'volumeName: data-pv\n  storageClassName: fast', success: ({ analysis }) => noUnresolved(analysis) && nodesOf(analysis, 'VolumeAttachment').length === 1 && rawIncludes(analysis, 'PersistentVolumeClaim', 'storageClassName":"fast"') },
  },
  {
    id: 'gitops', title: 'GitOps', level: 'advanced', summary: 'Desired snapshots, local diffs, and rollback.',
    concept: ['GitOps compares desired snapshots before reconciliation and rollback.', 'This lesson diffs local configurations only; it does not poll a repository or inspect cluster drift.'],
    source: desiredSnapshot.replace('replicas: 3', 'replicas: 2'), viewMode: 'application',
    resourceNotes: { Deployment: 'The candidate snapshot differs from desired and last-synced snapshots.', Service: 'Selector configuration remains part of each desired snapshot.' },
    flow: ['Compare the candidate with desired state.', 'Explain the local diff without calling it observed drift.', 'Roll back to the desired snapshot and verify semantic equality.'],
    experiment: { instruction: 'Change the candidate to four replicas and inspect the desired-state diff.', find: 'replicas: 2', replacement: 'replicas: 4' },
    check: { question: 'What does this local diff represent?', options: [{ id: 'desired', text: 'A difference between desired snapshots, not live cluster drift' }, { id: 'cluster', text: 'Proof of a cluster apply' }], answerId: 'desired', explanation: 'No repository or cluster action occurs in this lesson.' },
    challenge: { instruction: 'Roll back to the three-replica desired snapshot.', find: 'replicas: 4', replacement: 'replicas: 3', success: ({ analysis, contextAnalyses }) => nodesOf(analysis, 'Pod').length === 3 && contextAnalyses.desired?.graph.nodes.length === analysis.graph.nodes.length && contextAnalyses.desired.graph.edges.length === analysis.graph.edges.length },
    contexts: [
      { id: 'desired', label: 'Desired snapshot', source: desiredSnapshot },
      { id: 'last-synced', label: 'Last-synced snapshot', source: desiredSnapshot.replace('replicas: 3', 'replicas: 2').replace('nginx:1.27', 'nginx:1.26') },
    ],
  },
  {
    id: 'multi-cluster', title: 'Multi-cluster concepts', level: 'advanced', summary: 'Isolated contexts and explicit service-export intent.',
    concept: ['Clusters are independent API contexts; equal names and labels do not create cross-cluster connectivity.', 'The lesson analyzes east and west separately and models export intent without claiming DNS or networking.'],
    source: eastSource, viewMode: 'application',
    resourceNotes: { Deployment: 'Each context has an independent workload.', Service: 'Service selection stays within its own context.', ExportIntent: 'The export-intent flag is lesson configuration, not a controller action.' },
    flow: ['Analyze east and west independently.', 'Rename the east Service and inspect only the east diff.', 'Enable export intent while real MCS, DNS, and traffic remain unknown.'],
    experiment: { instruction: 'Rename the east Service to web-export and verify west is unchanged.', find: 'kind: Service\nmetadata:\n  name: web', replacement: 'kind: Service\nmetadata:\n  name: web-export' },
    check: { question: 'Do identical labels connect clusters?', options: [{ id: 'isolated', text: 'No, explicit connectivity and export machinery are required' }, { id: 'connected', text: 'Yes, automatically' }], answerId: 'isolated', explanation: 'Independent contexts do not share selectors or service discovery.' },
    challenge: { instruction: 'Enable export intent for web-export while both contexts remain independently valid.', find: 'enabled: "false"', replacement: 'enabled: "true"', success: ({ analysis, contextAnalyses }) => {
      const east = contextAnalyses.east
      const west = contextAnalyses.west
      return Boolean(east?.valid && west?.valid && east.graph.edges.some((edge) => edge.type === 'selector') && west.graph.edges.some((edge) => edge.type === 'selector') && rawIncludes(analysis, 'Service', 'web-export') && rawIncludes(analysis, 'ExportIntent', 'enabled":"true"'))
    } },
    contexts: [{ id: 'east', label: 'Simulated east cluster', source: eastSource }, { id: 'west', label: 'Simulated west cluster', source: westSource }],
  },
]
