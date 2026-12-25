// SPDX-License-Identifier: AGPL-3.0-only
import type { ExampleProject } from './types'

export const findTheBugsFiles: ExampleProject['files'] = [
  {
    fileName: 'app.yaml',
    source: `# This project has three mistakes. Open Diagnostics and select the resources to find them.
apiVersion: apps/v1
kind: Deployment
metadata:
  name: catalog
  namespace: practice
  labels:
    app: catalog
spec:
  replicas: 1
  selector:
    matchLabels:
      app: catalog
  template:
    metadata:
      labels:
        app: catalog
    spec:
      containers:
        - name: catalog
          image: nginx:1.27.3-alpine
          ports:
            - name: http
              containerPort: 80
          volumeMounts:
            - name: settings
              mountPath: /etc/catalog
              readOnly: true
          resources:
            requests:
              cpu: 100m
              memory: 128Mi
            limits:
              cpu: 500m
              memory: 256Mi
      volumes:
        - name: settings
          configMap:
            name: catalog-settings
`,
  },
  {
    fileName: 'network.yaml',
    source: `# Service and Ingress that expose the practice catalog.
apiVersion: v1
kind: Service
metadata:
  name: catalog
  namespace: practice
spec:
  selector:
    app: catalogue
  ports:
    - name: http
      port: 80
      targetPort: 80
---
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: catalog-entry
  namespace: practice
spec:
  ingressClassName: nginx
  rules:
    - http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: catalog-api
                port:
                  number: 80
`,
  },
]
