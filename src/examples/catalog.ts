// SPDX-License-Identifier: AGPL-3.0-only
import type { ExampleProject } from './types'
import { storefrontFiles } from './storefront'
import { webShopFiles } from './webShop'
import { eventPipelineFiles } from './eventPipeline'
import { teamAccessFiles } from './teamAccess'
import { findTheBugsFiles } from './findTheBugs'

export const exampleProjects: readonly ExampleProject[] = [
  {
    id: 'storefront',
    title: 'Storefront',
    summary: 'A web Deployment with a cache sidecar and a Service in front of it.',
    teaches: ['Deployments', 'Services', 'Pod labels and selectors'],
    files: storefrontFiles,
  },
  {
    id: 'web-shop',
    title: 'Web shop in three tiers',
    summary: 'A web, API, and database split across Services, an Ingress, and autoscaling.',
    teaches: ['Ingress routing', 'ConfigMaps and probes', 'StatefulSets with storage'],
    files: webShopFiles,
  },
  {
    id: 'event-pipeline',
    title: 'Jobs and scheduled work',
    summary: 'A worker, a one-off Job, and a nightly CronJob sharing one report volume.',
    teaches: ['Jobs and CronJobs', 'Shared PersistentVolumeClaims', 'ConfigMap volumes'],
    files: eventPipelineFiles,
  },
  {
    id: 'team-access',
    title: 'Team access and network rules',
    summary: 'A ServiceAccount with limited read access and a network policy that gates traffic.',
    teaches: ['ServiceAccounts and RBAC', 'Default-deny NetworkPolicy', 'Pod label selection'],
    files: teamAccessFiles,
  },
  {
    id: 'find-the-bugs',
    title: 'Find the bugs',
    summary: 'A practice project with three mistakes to find and fix in Diagnostics.',
    teaches: ['Reading Diagnostics', 'Selectors that match nothing', 'Missing references'],
    files: findTheBugsFiles,
  },
]
