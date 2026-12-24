// SPDX-License-Identifier: AGPL-3.0-only
import type { LessonDefinition } from './types'
import { nodesOf, noUnresolved } from './lessonHelpers'

function hasSpec(analysis: Parameters<LessonDefinition['challenge']['success']>[0]['analysis'], kind: string, fragment: string): boolean {
  return analysis.resources.some((resource) => resource.kind === kind && JSON.stringify(resource.raw).includes(fragment))
}

export const intermediateLessons: LessonDefinition[] = [
  {
    id: 'statefulsets', title: 'StatefulSets', level: 'intermediate', summary: 'Ordinal identity and per-Pod claims.',
    concept: ['StatefulSets give Pods stable ordinal names and ordered management.', 'volumeClaimTemplates derive one expected claim per ordinal without claiming live binding.'],
    source: `apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: db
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
          image: postgres:17
  volumeClaimTemplates:
    - metadata:
        name: data
      spec:
        accessModes: [ReadWriteOnce]
        resources:
          requests:
            storage: 1Gi
`, viewMode: 'workload', resourceNotes: { StatefulSet: 'Ordinal Pods and claims are derived from replicas and templates.', PersistentVolumeClaim: 'Each expected claim follows the ordinal naming convention.' },
    flow: ['Read replicas and volumeClaimTemplates.', 'Derive ordered Pod names.', 'Derive per-ordinal claims; DNS and binding remain unknown.'],
    experiment: { instruction: 'Scale from 2 to 3 and inspect the new ordinal and claim.', find: 'replicas: 2', replacement: 'replicas: 3' },
    check: { question: 'What is stable in a StatefulSet?', options: [{ id: 'ordinal', text: 'Ordinal Pod and claim identity' }, { id: 'random', text: 'Random names on every reconciliation' }], answerId: 'ordinal', explanation: 'StatefulSet identity is ordinal and stable.' },
    challenge: { instruction: 'Scale to 4 and verify four ordinals and four expected claims.', find: 'replicas: 3', replacement: 'replicas: 4', success: ({ analysis }) => nodesOf(analysis, 'Pod').length === 4 && nodesOf(analysis, 'PersistentVolumeClaim').length === 4 },
  },
  {
    id: 'daemonsets', title: 'DaemonSets', level: 'intermediate', summary: 'One Pod per eligible declared Node.',
    concept: ['DaemonSets target eligible Nodes rather than a replica count.', 'Without declared Nodes the engine does not invent a Pod count.'],
    source: `apiVersion: v1
kind: Node
metadata:
  name: worker-a
  labels:
    zone: a
---
apiVersion: v1
kind: Node
metadata:
  name: worker-b
  labels:
    zone: b
---
apiVersion: apps/v1
kind: DaemonSet
metadata:
  name: agent
spec:
  selector:
    matchLabels:
      app: agent
  template:
    metadata:
      labels:
        app: agent
    spec:
      nodeSelector:
        zone: a
      containers:
        - name: agent
          image: fluentd:latest
`, viewMode: 'application', resourceNotes: { DaemonSet: 'The nodeSelector determines eligible declared Nodes.', Node: 'Only worker-a initially matches.' },
    flow: ['Read declared Nodes.', 'Evaluate selectors and taints.', 'Create expected Pods only for eligible Nodes.'],
    experiment: { instruction: 'Point the agent at worker-b and inspect the placement diff.', find: 'nodeSelector:\n        zone: a', replacement: 'nodeSelector:\n        zone: b' },
    check: { question: 'Can a DaemonSet Pod count be inferred without Nodes?', options: [{ id: 'no', text: 'No, eligible Nodes are required' }, { id: 'yes', text: 'Yes, always use one' }], answerId: 'no', explanation: 'The actual eligible Node set determines expected DaemonSet Pods.' },
    challenge: { instruction: 'Restore placement on worker-a only.', find: 'nodeSelector:\n        zone: b', replacement: 'nodeSelector:\n        zone: a', success: ({ analysis }) => nodesOf(analysis, 'Pod').length === 1 && nodesOf(analysis, 'Pod')[0]?.name.includes('worker-a') === true },
  },
  {
    id: 'jobs-cronjobs', title: 'Jobs and CronJobs', level: 'intermediate', summary: 'Finite work and schedules.',
    concept: ['Jobs use completions and parallelism for run-to-completion work.', 'CronJobs declare schedules and job templates; no current Job or Pod is invented without a firing time.'],
    source: `apiVersion: batch/v1
kind: Job
metadata:
  name: migration
spec:
  completions: 2
  parallelism: 1
  template:
    spec:
      restartPolicy: Never
      containers:
        - name: migrate
          image: busybox:1.37
---
apiVersion: batch/v1
kind: CronJob
metadata:
  name: report
spec:
  schedule: "0 1 * * *"
  suspend: false
  jobTemplate:
    spec:
      template:
        spec:
          restartPolicy: Never
          containers:
            - name: report
              image: busybox:1.37
`, viewMode: 'workload', resourceNotes: { Job: 'Expected Pods come from completions and parallelism.', CronJob: 'The schedule and suspend flag are configuration, not a current run.' },
    flow: ['Read Job completion requirements.', 'Derive expected Job Pods.', 'Explain CronJob timing as an assumption, not a live event.'],
    experiment: { instruction: 'Increase Job completions to 3.', find: 'completions: 2', replacement: 'completions: 3' },
    check: { question: 'What does a CronJob schedule create by itself?', options: [{ id: 'template', text: 'A schedule and Job template, not a current Pod' }, { id: 'running', text: 'A continuously running Pod' }], answerId: 'template', explanation: 'A run requires a firing time and controller action.' },
    challenge: { instruction: 'Suspend the CronJob while retaining three expected Job Pods.', find: 'suspend: false', replacement: 'suspend: true', success: ({ analysis }) => nodesOf(analysis, 'Pod').length === 3 && hasSpec(analysis, 'CronJob', 'suspend":true') },
  },
  {
    id: 'probes', title: 'Probes', level: 'intermediate', summary: 'Startup, readiness, and liveness.',
    concept: ['Readiness affects endpoint eligibility; liveness affects restart behavior.', 'Probe declarations do not execute requests or prove outcomes.'],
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
          readinessProbe:
            httpGet:
              path: /ready
              port: http
          livenessProbe:
            httpGet:
              path: /health
              port: http
`, viewMode: 'workload', resourceNotes: { Deployment: 'Probe paths and named ports live in the Pod template.' },
    flow: ['Wait for startup if configured.', 'Evaluate readiness for intended endpoint eligibility.', 'Use liveness for expected restart behavior; actual probes are unknown.'],
    experiment: { instruction: 'Break the readiness named port.', find: 'readinessProbe:\n            httpGet:\n              path: /ready\n              port: http', replacement: 'readinessProbe:\n            httpGet:\n              path: /ready\n              port: wrong' },
    check: { question: 'Which probe controls readiness?', options: [{ id: 'readiness', text: 'The readinessProbe, not livenessProbe' }, { id: 'liveness', text: 'The livenessProbe only' }], answerId: 'readiness', explanation: 'Readiness and liveness have different consequences.' },
    challenge: { instruction: 'Restore the named HTTP port for readiness.', find: 'readinessProbe:\n            httpGet:\n              path: /ready\n              port: wrong', replacement: 'readinessProbe:\n            httpGet:\n              path: /ready\n              port: http', success: ({ analysis }) => hasSpec(analysis, 'Deployment', 'readinessProbe":{"httpGet":{"path":"/ready","port":"http"}') },
  },
  {
    id: 'resource-requests', title: 'Resource requests and limits', level: 'intermediate', summary: 'Scheduling inputs and enforcement concepts.',
    concept: ['Requests guide scheduling; limits constrain CPU/memory behavior.', 'Requests are not actual usage, and missing metrics are not zero usage.'],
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
          resources:
            requests:
              cpu: 250m
              memory: 128Mi
            limits:
              cpu: 500m
              memory: 256Mi
---
apiVersion: v1
kind: ResourceQuota
metadata:
  name: compute
spec:
  hard:
    requests.memory: 1Gi
`, viewMode: 'application', resourceNotes: { Deployment: 'Requests and limits are explicit template fields.', ResourceQuota: 'The quota supplies a declared memory budget.' },
    flow: ['Read requests and limits.', 'Compare requests with declared quota assumptions.', 'Keep actual usage, throttling, and OOM events unknown.'],
    experiment: { instruction: 'Raise the memory request to 512Mi and inspect the configuration diff.', find: 'memory: 128Mi', replacement: 'memory: 512Mi' },
    check: { question: 'What does a memory request measure?', options: [{ id: 'desired', text: 'Declared scheduling demand, not live usage' }, { id: 'usage', text: 'Current memory consumption' }], answerId: 'desired', explanation: 'Usage requires metrics; a request is desired scheduling input.' },
    challenge: { instruction: 'Set a 256Mi request within the declared 1Gi quota.', find: 'memory: 512Mi', replacement: 'memory: 256Mi', success: ({ analysis }) => hasSpec(analysis, 'Deployment', 'requests":{"cpu":"250m","memory":"256Mi"') && hasSpec(analysis, 'Deployment', 'limits') },
  },
  {
    id: 'autoscaling', title: 'Autoscaling', level: 'intermediate', summary: 'Targets, bounds, and metric assumptions.',
    concept: ['HPA references a scalable workload and min/max replica bounds.', 'Recommendations require metrics; missing metrics are unknown, never zero.'],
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
---
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: web
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: web
  minReplicas: 2
  maxReplicas: 5
  metrics:
    - type: Resource
      resource:
        name: cpu
        target:
          type: Utilization
          averageUtilization: 70
`, viewMode: 'application', resourceNotes: { HorizontalPodAutoscaler: 'The target, bounds, and utilization threshold are real fields.' },
    flow: ['Resolve scaleTargetRef.', 'Read min/max and metric target.', 'Explain hypothetical recommendations only with supplied metrics.'],
    experiment: { instruction: 'Lower maxReplicas to 3.', find: 'maxReplicas: 5', replacement: 'maxReplicas: 3' },
    check: { question: 'What does missing HPA metrics mean?', options: [{ id: 'unknown', text: 'Recommendation is unknown' }, { id: 'zero', text: 'Usage is zero' }], answerId: 'unknown', explanation: 'Missing data must not be interpreted as zero utilization.' },
    challenge: { instruction: 'Set an 80 percent target while retaining the max of 3.', find: 'averageUtilization: 70', replacement: 'averageUtilization: 80', success: ({ analysis }) => hasSpec(analysis, 'HorizontalPodAutoscaler', 'averageUtilization":80') && hasSpec(analysis, 'HorizontalPodAutoscaler', 'maxReplicas":3') },
  },
  {
    id: 'affinity', title: 'Affinity and anti-affinity', level: 'intermediate', summary: 'Required rules and topology.',
    concept: ['Node affinity filters candidates; Pod affinity and anti-affinity consider other Pod placements.', 'Required and preferred rules are different, and preferred scoring is not guessed.'],
    source: `apiVersion: v1
kind: Node
metadata:
  name: zone-a
  labels:
    topology.kubernetes.io/zone: a
---
apiVersion: v1
kind: Node
metadata:
  name: zone-b
  labels:
    topology.kubernetes.io/zone: b
---
apiVersion: apps/v1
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
      affinity:
        nodeAffinity:
          requiredDuringSchedulingIgnoredDuringExecution:
            nodeSelectorTerms:
              - matchExpressions:
                  - key: topology.kubernetes.io/zone
                    operator: In
                    values: [a]
      containers:
        - name: app
          image: nginx:1.27
`, viewMode: 'application', resourceNotes: { Deployment: 'The required expression matches only zone-a.', Node: 'Declared labels supply topology evidence.' },
    flow: ['Evaluate required node affinity.', 'List matching and blocked Nodes.', 'Keep preferred scoring and exact placement unknown.'],
    experiment: { instruction: 'Make the required zone impossible to match.', find: 'values: [a]', replacement: 'values: [missing]' },
    check: { question: 'What does required node affinity do?', options: [{ id: 'filter', text: 'Filters eligible Nodes' }, { id: 'proof', text: 'Proves the final Node choice' }], answerId: 'filter', explanation: 'Eligibility does not reveal scheduler scoring or final placement.' },
    challenge: { instruction: 'Restore zone-a as the required topology.', find: 'values: [missing]', replacement: 'values: [a]', success: ({ analysis }) => hasSpec(analysis, 'Deployment', 'values":["a"]') && nodesOf(analysis, 'Node').length === 2 },
  },
  {
    id: 'taints', title: 'Taints and tolerations', level: 'intermediate', summary: 'Node restrictions and workload permissions.',
    concept: ['NoSchedule taints block Pods without matching tolerations.', 'A toleration permits placement but does not attract a Pod or prove scheduling.'],
    source: `apiVersion: v1
kind: Node
metadata:
  name: ml-node
  labels:
    dedicated: ml
spec:
  taints:
    - key: dedicated
      value: ml
      effect: NoSchedule
---
apiVersion: v1
kind: Pod
metadata:
  name: trainer
spec:
  tolerations:
    - key: dedicated
      operator: Equal
      value: ml
      effect: NoSchedule
  containers:
    - name: trainer
      image: busybox:1.37
`, viewMode: 'cluster', resourceNotes: { Node: 'The NoSchedule taint requires a matching toleration.', Pod: 'The toleration is permission, not attraction.' },
    flow: ['Read Node taints.', 'Compare toleration key/value/effect.', 'Explain eligibility without claiming selection.'],
    experiment: { instruction: 'Remove the toleration and inspect the blocked placement.', find: '  tolerations:\n    - key: dedicated\n      operator: Equal\n      value: ml\n      effect: NoSchedule\n', replacement: '' },
    check: { question: 'Does a toleration attract a Pod?', options: [{ id: 'permit', text: 'No, it only permits a matching taint' }, { id: 'attract', text: 'Yes, always' }], answerId: 'permit', explanation: 'Affinity attracts; tolerations only permit.' },
    challenge: { instruction: 'Restore the exact dedicated=ml NoSchedule toleration.', find: '  containers:\n', replacement: '  tolerations:\n    - key: dedicated\n      operator: Equal\n      value: ml\n      effect: NoSchedule\n  containers:\n', success: ({ analysis }) => hasSpec(analysis, 'Pod', 'tolerations') && hasSpec(analysis, 'Pod', 'NoSchedule') },
  },
  {
    id: 'rbac', title: 'RBAC', level: 'intermediate', summary: 'Identity, rules, and scoped bindings.',
    concept: ['ServiceAccounts provide workload identity; Roles and bindings grant declared permissions.', 'Rule evaluation is educational, not a live API-server authorization result.'],
    source: `apiVersion: v1
kind: ServiceAccount
metadata:
  name: reader
---
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata:
  name: config-reader
rules:
  - apiGroups: [""]
    resources: [configmaps]
    verbs: [get, list]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata:
  name: read-config
subjects:
  - kind: ServiceAccount
    name: reader
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: Role
  name: config-reader
---
apiVersion: v1
kind: Pod
metadata:
  name: app
spec:
  serviceAccountName: reader
  containers:
    - name: app
      image: nginx:1.27
`, viewMode: 'security', resourceNotes: { ServiceAccount: 'The Pod uses this identity.', Role: 'Only get/list ConfigMaps is intended.', RoleBinding: 'The binding connects identity and Role.' },
    flow: ['Resolve Pod ServiceAccount.', 'Resolve RoleBinding subjects and roleRef.', 'Evaluate hypothetical requests from declared rules; live authorization is unknown.'],
    experiment: { instruction: 'Remove list permission and inspect the rule diff.', find: 'verbs: [get, list]', replacement: 'verbs: [get]' },
    check: { question: 'What connects a ServiceAccount to a Role?', options: [{ id: 'binding', text: 'A RoleBinding or ClusterRoleBinding' }, { id: 'service', text: 'A Service selector' }], answerId: 'binding', explanation: 'Bindings connect subjects to Roles.' },
    challenge: { instruction: 'Restore get and list without adding wildcard permissions.', find: 'verbs: [get]', replacement: 'verbs: [get, list]', success: ({ analysis }) => noUnresolved(analysis) && hasSpec(analysis, 'Role', 'get') && hasSpec(analysis, 'Role', 'list') && !hasSpec(analysis, 'Role', '"*"') },
  },
  {
    id: 'networkpolicies', title: 'NetworkPolicies', level: 'intermediate', summary: 'Policy selection and hypothetical traffic rules.',
    concept: ['NetworkPolicies select Pods and declare ingress/egress peers and ports.', 'Declared policy is not proof of CNI support, packets, drops, or observed flows.'],
    source: `apiVersion: v1
kind: Pod
metadata:
  name: frontend
  labels:
    app: frontend
spec:
  containers:
    - name: app
      image: nginx:1.27
---
apiVersion: v1
kind: Pod
metadata:
  name: backend
  labels:
    app: backend
spec:
  containers:
    - name: app
      image: nginx:1.27
      ports:
        - containerPort: 8080
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: backend-access
spec:
  podSelector:
    matchLabels:
      app: backend
  policyTypes: [Ingress]
  ingress:
    - from:
        - podSelector:
            matchLabels:
              app: frontend
      ports:
        - protocol: TCP
          port: 8080
`, viewMode: 'application', resourceNotes: { NetworkPolicy: 'The policy selects backend and declares frontend/TCP 8080.', Pod: 'Pod labels determine selection.' },
    flow: ['Select target Pods.', 'Evaluate declared peer and port rules.', 'Treat CNI enforcement and live traffic as unknown.'],
    experiment: { instruction: 'Change the allowed port to 9090 and inspect the simulated request consequence.', find: 'port: 8080', replacement: 'port: 9090' },
    check: { question: 'What does a NetworkPolicy manifest prove?', options: [{ id: 'rules', text: 'Declared policy rules, not live packets' }, { id: 'packets', text: 'Actual allowed connections' }], answerId: 'rules', explanation: 'Enforcement and traffic require a cluster and CNI evidence.' },
    challenge: { instruction: 'Restore frontend access on TCP 8080 only.', find: 'port: 9090', replacement: 'port: 8080', success: ({ analysis }) => hasSpec(analysis, 'NetworkPolicy', 'port":8080') && hasSpec(analysis, 'NetworkPolicy', 'app":"frontend') },
  },
]
