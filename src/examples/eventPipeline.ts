// SPDX-License-Identifier: AGPL-3.0-only
import type { ExampleProject } from './types'

export const eventPipelineFiles: ExampleProject['files'] = [
  {
    fileName: 'worker.yaml',
    source: `# Background worker: settings arrive through a ConfigMap volume, and a Service exposes its metrics port.
apiVersion: v1
kind: ConfigMap
metadata:
  name: worker-settings
  namespace: pipeline
data:
  queue-name: reports
  batch-size: "50"
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: worker
  namespace: pipeline
  labels:
    app: worker
spec:
  replicas: 2
  selector:
    matchLabels:
      app: worker
  template:
    metadata:
      labels:
        app: worker
    spec:
      containers:
        - name: worker
          image: busybox:1.36.1
          command: ["sh", "-c", "while true; do sleep 30; done"]
          ports:
            - name: metrics
              containerPort: 9100
          volumeMounts:
            - name: settings
              mountPath: /etc/worker
              readOnly: true
          resources:
            requests:
              cpu: 50m
              memory: 32Mi
            limits:
              cpu: 200m
              memory: 64Mi
      volumes:
        - name: settings
          configMap:
            name: worker-settings
---
apiVersion: v1
kind: Service
metadata:
  name: worker-metrics
  namespace: pipeline
spec:
  selector:
    app: worker
  ports:
    - name: metrics
      port: 9100
      targetPort: 9100
`,
  },
  {
    fileName: 'jobs.yaml',
    source: `# Jobs that write reports to the reports claim: a one-off preparation Job and a nightly CronJob.
apiVersion: batch/v1
kind: Job
metadata:
  name: prepare-store
  namespace: pipeline
spec:
  backoffLimit: 2
  template:
    spec:
      restartPolicy: Never
      containers:
        - name: prepare
          image: busybox:1.36.1
          command: ["sh", "-c", "mkdir -p /reports/daily && echo ready > /reports/daily/status.txt"]
          volumeMounts:
            - name: reports
              mountPath: /reports
          resources:
            requests:
              cpu: 50m
              memory: 32Mi
            limits:
              cpu: 200m
              memory: 64Mi
      volumes:
        - name: reports
          persistentVolumeClaim:
            claimName: reports
---
apiVersion: batch/v1
kind: CronJob
metadata:
  name: nightly-report
  namespace: pipeline
spec:
  schedule: "0 2 * * *"
  concurrencyPolicy: Forbid
  jobTemplate:
    spec:
      backoffLimit: 1
      template:
        spec:
          restartPolicy: OnFailure
          containers:
            - name: report
              image: busybox:1.36.1
              command: ["sh", "-c", "date > /reports/last-run.txt"]
              volumeMounts:
                - name: reports
                  mountPath: /reports
              resources:
                requests:
                  cpu: 50m
                  memory: 32Mi
                limits:
                  cpu: 200m
                  memory: 64Mi
          volumes:
            - name: reports
              persistentVolumeClaim:
                claimName: reports
`,
  },
  {
    fileName: 'storage.yaml',
    source: `# Claim for report files, shared by the preparation Job and the nightly CronJob.
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: reports
  namespace: pipeline
spec:
  accessModes:
    - ReadWriteOnce
  resources:
    requests:
      storage: 1Gi
`,
  },
]
