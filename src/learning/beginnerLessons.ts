import type { LessonDefinition } from './types'
import { declaredContainers, edgesOf, hasDiagnostic, nodesOf, noUnresolved } from './lessonHelpers'

const podWithApp = `apiVersion: v1
kind: Pod
metadata:
  name: app
  labels:
    app: learning
spec:
  containers:
    - name: app
      image: nginx:1.27
      ports:
        - name: http
          containerPort: 8080
`

export const beginnerLessons: LessonDefinition[] = [
  {
    id: 'containers', title: 'What is a container?', level: 'beginner',
    summary: 'Images, containers, and the Pod wrapper.',
    concept: ['A container image packages a process and its filesystem dependencies.', 'Kubernetes runs containers inside Pods; the image declaration does not prove a pull or running process.'],
    source: podWithApp, viewMode: 'workload',
    resourceNotes: { Pod: 'Inspect the container name, image, and declared port in the real Pod.' },
    flow: ['Read the image declaration.', 'Inspect the container nested in the Pod spec.', 'Treat startup and image-pull state as unknown.'],
    experiment: { instruction: 'Change the image tag and inspect the real diff.', find: 'nginx:1.27', replacement: 'nginx:1.28' },
    check: { question: 'What wraps a container in Kubernetes?', options: [{ id: 'pod', text: 'A Pod' }, { id: 'service', text: 'A Service' }], answerId: 'pod', explanation: 'A Pod is the Kubernetes scheduling wrapper for one or more containers.' },
    challenge: { instruction: 'Add a metrics sidecar so the Pod declares two containers.', find: '          containerPort: 8080', replacement: '          containerPort: 8080\n    - name: metrics\n      image: prom/node-exporter:latest', success: ({ analysis }) => declaredContainers(analysis) === 2 && nodesOf(analysis, 'Pod')[0]?.containers.some((container) => container.name === 'metrics') === true },
  },
  {
    id: 'pods', title: 'What is a Pod?', level: 'beginner',
    summary: 'Shared scheduling, networking, and volumes.',
    concept: ['A Pod schedules its containers together on one Node.', 'Containers in a Pod can share volumes and network namespaces, but readiness and restarts are not inferred.'],
    source: `${podWithApp}    - name: metrics\n      image: prom/node-exporter:latest\n  volumes:\n    - name: scratch\n      emptyDir: {}\n`, viewMode: 'workload',
    resourceNotes: { Pod: 'The example has two containers and a shared emptyDir volume.' },
    flow: ['Schedule the Pod as one unit.', 'Prepare declared volumes.', 'Start containers only as an expected flow; runtime state is unknown.'],
    experiment: { instruction: 'Remove the metrics container and inspect the container-count diff.', find: '    - name: metrics\n      image: prom/node-exporter:latest\n', replacement: '' },
    check: { question: 'What do containers in one Pod share?', options: [{ id: 'node', text: 'A scheduled Node and can share volumes/networking' }, { id: 'cluster', text: 'Every container in the cluster' }], answerId: 'node', explanation: 'Pod containers are co-scheduled and can use declared shared volumes and networking.' },
    challenge: { instruction: 'Restore the two-container Pod while retaining its shared volume.', find: '  volumes:\n', replacement: '    - name: metrics\n      image: prom/node-exporter:latest\n  volumes:\n', success: ({ analysis }) => declaredContainers(analysis) === 2 && analysis.resources[0]?.spec.volumes !== undefined },
  },
  {
    id: 'deployments', title: 'Why do Deployments exist?', level: 'beginner',
    summary: 'Replicas, Pod templates, and expected reconciliation.',
    concept: ['A Deployment declares desired replicas and a Pod template.', 'The engine derives an expected ReplicaSet and Pods statically; this is not rollout health.'],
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
    resourceNotes: { Deployment: 'Desired state comes from replicas and the Pod template.', ReplicaSet: 'The expected controller is derived from the Deployment.', Pod: 'Each expected Pod comes from the same template.' },
    flow: ['Read replicas and the template.', 'Derive the expected ReplicaSet.', 'Derive expected Pods and container instances without claiming controller events.'],
    experiment: { instruction: 'Scale from 2 to 4 and review the expected Pod/container diff.', find: 'replicas: 2', replacement: 'replicas: 4' },
    check: { question: 'Which object maintains Deployment replicas?', options: [{ id: 'rs', text: 'A ReplicaSet' }, { id: 'service', text: 'A Service' }], answerId: 'rs', explanation: 'A Deployment manages ReplicaSets, which maintain matching Pods.' },
    challenge: { instruction: 'Scale to 5 and verify all expected Pods use the template.', find: 'replicas: 4', replacement: 'replicas: 5', success: ({ analysis }) => nodesOf(analysis, 'Pod').length === 5 && nodesOf(analysis, 'Pod').every((pod) => pod.containers[0]?.image === 'nginx:1.27') },
  },
  {
    id: 'services', title: 'How Services work', level: 'beginner',
    summary: 'Selectors, stable access, and scenario G.',
    concept: ['A Service selects same-namespace Pods by labels and declares port/targetPort.', 'A selector mismatch removes statically derived relationships; actual endpoints and traffic remain unknown.'],
    source: `apiVersion: apps/v1
kind: Deployment
metadata:
  name: storefront
spec:
  replicas: 2
  selector:
    matchLabels:
      app: storefront
  template:
    metadata:
      labels:
        app: storefront
    spec:
      containers:
        - name: app
          image: nginx:1.27
          ports:
            - containerPort: 8080
---
apiVersion: v1
kind: Service
metadata:
  name: storefront
spec:
  selector:
    app: storefront
  ports:
    - port: 80
      targetPort: 8080
`, viewMode: 'network',
    resourceNotes: { Service: 'The selector and ports determine intended access.', Pod: 'Expected Pods are selected only when their labels and namespace match.' },
    flow: ['Compare Service selector labels with expected Pods.', 'Derive selector relationships.', 'Scenario G: break the selector, inspect the disconnected path, then repair it.'],
    experiment: { instruction: 'Break only the Service selector to reproduce scenario G.', find: 'spec:\n  selector:\n    app: storefront\n  ports:', replacement: 'spec:\n  selector:\n    app: missing\n  ports:' },
    check: { question: 'Why did the selector relationships disappear?', options: [{ id: 'labels', text: 'No same-namespace expected Pod has app=missing' }, { id: 'deleted', text: 'The Deployment was deleted' }], answerId: 'labels', explanation: 'The Deployment remains; its labels no longer satisfy the Service selector.' },
    challenge: { instruction: 'repair the selector and confirm both expected Pods are selected again.', find: 'spec:\n  selector:\n    app: missing\n  ports:', replacement: 'spec:\n  selector:\n    app: storefront\n  ports:', success: ({ analysis }) => edgesOf(analysis, 'selector').length === 2 && !hasDiagnostic(analysis, 'service-no-matching-pods') },
  },
  {
    id: 'ingress', title: 'How Ingress works', level: 'beginner',
    summary: 'Host/path rules and Service backends.',
    concept: ['Ingress maps host/path rules to Service backends.', 'A manifest does not provision an Ingress controller, external address, DNS, or traffic.'],
    source: `apiVersion: apps/v1
kind: Deployment
metadata:
  name: api
spec:
  replicas: 1
  selector:
    matchLabels:
      app: api
  template:
    metadata:
      labels:
        app: api
    spec:
      containers:
        - name: api
          image: nginx:1.27
---
apiVersion: v1
kind: Service
metadata:
  name: api
spec:
  selector:
    app: api
  ports:
    - port: 80
---
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: api
spec:
  rules:
    - host: example.test
      http:
        paths:
          - path: /api
            pathType: Prefix
            backend:
              service:
                name: api
                port:
                  number: 80
`, viewMode: 'network',
    resourceNotes: { Ingress: 'Rules point to the actual Service backend.', Service: 'The Service selects the workload.' },
    flow: ['External client is an intended actor.', 'Match the host/path rule.', 'Resolve Service backend and selected Pods; live routing is unknown.'],
    experiment: { instruction: 'Change the public path and inspect the configuration diff.', find: 'path: /api', replacement: 'path: /broken' },
    check: { question: 'What does an Ingress backend reference?', options: [{ id: 'service', text: 'A Service' }, { id: 'node', text: 'A Node directly' }], answerId: 'service', explanation: 'Ingress routes to a Service, which selects Pods.' },
    challenge: { instruction: 'Restore the /api route and verify the backend resolves.', find: 'path: /broken', replacement: 'path: /api', success: ({ analysis }) => noUnresolved(analysis) && analysis.resources.some((resource) => resource.kind === 'Ingress' && JSON.stringify(resource.spec).includes('/api')) },
  },
  {
    id: 'configmaps-secrets', title: 'ConfigMaps and Secrets', level: 'beginner',
    summary: 'References, keys, and redaction.',
    concept: ['ConfigMaps hold non-sensitive configuration; Secrets require careful handling and base64 is not encryption.', 'KubeCanvas resolves names and keys without displaying Secret values in graphs, progress, summaries, or learning exports.'],
    source: `apiVersion: v1
kind: ConfigMap
metadata:
  name: settings
data:
  mode: learning
---
apiVersion: v1
kind: Secret
metadata:
  name: credentials
stringData:
  token: lesson-config-secret-never-export
---
apiVersion: v1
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
`, viewMode: 'security',
    resourceNotes: { ConfigMap: 'The mode key is non-sensitive lesson configuration.', Secret: 'Only the Secret name and key are used; the fixture value is always redacted.', Pod: 'Environment references resolve through actual fields.' },
    flow: ['Declare ConfigMap and Secret data.', 'Resolve named references and keys.', 'Display only redacted structure and keep runtime injection unknown.'],
    experiment: { instruction: 'Break the ConfigMap reference and inspect the unresolved relationship.', find: 'configMapKeyRef:\n              name: settings', replacement: 'configMapKeyRef:\n              name: missing' },
    check: { question: 'What can the learning progress record contain?', options: [{ id: 'redaction', text: 'Lesson and answer IDs, never the Secret value' }, { id: 'value', text: 'The Secret stringData token' }], answerId: 'redaction', explanation: 'Progress stores IDs and completion state only; Secret values stay out.' },
    challenge: { instruction: 'Restore the ConfigMap name and verify both references resolve without exposing the token.', find: 'configMapKeyRef:\n              name: missing', replacement: 'configMapKeyRef:\n              name: settings', success: ({ analysis }) => noUnresolved(analysis) && edgesOf(analysis, 'explicit').length >= 2 && !JSON.stringify(analysis.graph).includes('lesson-config-secret-never-export') },
  },
  {
    id: 'persistent-storage', title: 'Persistent storage', level: 'beginner',
    summary: 'Claims, classes, volumes, and mounts.',
    concept: ['A PVC requests storage; a PV and StorageClass describe supply and provisioning.', 'Access modes and mount paths do not prove binding, attachment, or data availability.'],
    source: `apiVersion: storage.k8s.io/v1
kind: StorageClass
metadata:
  name: standard
provisioner: csi.example.test
---
apiVersion: v1
kind: PersistentVolume
metadata:
  name: data-pv
spec:
  storageClassName: standard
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
  storageClassName: standard
  accessModes: [ReadWriteOnce]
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
          mountPath: /data
  volumes:
    - name: data
      persistentVolumeClaim:
        claimName: data
`, viewMode: 'storage',
    resourceNotes: { PersistentVolumeClaim: 'The claim requests RWO storage.', PersistentVolume: 'The PV claimRef matches the PVC.', StorageClass: 'The class records a provisioner without invoking it.' },
    flow: ['Resolve the claim and PV.', 'Resolve StorageClass and access modes.', 'Inspect intended mount; actual CSI and kubelet actions are unknown.'],
    experiment: { instruction: 'Break claimName and inspect the missing claim consequence.', find: 'claimName: data', replacement: 'claimName: missing' },
    check: { question: 'What does a PVC represent?', options: [{ id: 'request', text: 'A request for storage' }, { id: 'proof', text: 'Proof that a volume is mounted' }], answerId: 'request', explanation: 'A claim is desired storage, not proof of binding or mounting.' },
    challenge: { instruction: 'Restore the claim and verify the complete storage references.', find: 'claimName: missing', replacement: 'claimName: data', success: ({ analysis }) => noUnresolved(analysis) && nodesOf(analysis, 'PersistentVolumeClaim').length === 1 && nodesOf(analysis, 'StorageClass').length === 1 },
  },
  {
    id: 'namespaces', title: 'Namespaces', level: 'beginner',
    summary: 'Name scope and same-namespace references.',
    concept: ['Namespaces partition resource names and reference lookup; they are not automatic network isolation.', 'Cluster-scoped and unknown-scope resources remain distinct from namespaced resources.'],
    source: `apiVersion: v1
kind: Namespace
metadata:
  name: team-a
---
apiVersion: v1
kind: Namespace
metadata:
  name: team-b
---
apiVersion: v1
kind: Pod
metadata:
  name: app
  namespace: team-a
  labels:
    app: web
spec:
  containers:
    - name: app
      image: nginx:1.27
---
apiVersion: v1
kind: Pod
metadata:
  name: app
  namespace: team-b
  labels:
    app: other
spec:
  containers:
    - name: app
      image: nginx:1.27
---
apiVersion: v1
kind: Service
metadata:
  name: web
  namespace: team-a
spec:
  selector:
    app: web
`, viewMode: 'namespace',
    resourceNotes: { Namespace: 'Two declared namespaces form separate name scopes.', Service: 'The selector works only within team-a.' },
    flow: ['Group resources by actual namespace.', 'Evaluate selectors within that namespace.', 'Keep cluster and unknown scopes separate.'],
    experiment: { instruction: 'Move only the Service to team-b and inspect the lost selection.', find: '  namespace: team-a\nspec:\n  selector:', replacement: '  namespace: team-b\nspec:\n  selector:' },
    check: { question: 'Does matching labels alone select across namespaces?', options: [{ id: 'no', text: 'No, Service selection is namespace-local' }, { id: 'yes', text: 'Yes, always' }], answerId: 'no', explanation: 'Names and labels do not bypass namespace scope.' },
    challenge: { instruction: 'Return the Service to team-a and restore its Pod relationship.', find: '  namespace: team-b\nspec:\n  selector:', replacement: '  namespace: team-a\nspec:\n  selector:', success: ({ analysis }) => edgesOf(analysis, 'selector').length === 1 && analysis.resources.some((resource) => resource.kind === 'Service' && resource.namespace === 'team-a') },
  },
]
