import { defineKind } from './shared'

export const podKind = defineKind({
  apiVersion: 'v1',
  kind: 'Pod',
  summary: "Containers, images, ports, volumes, service accounts, scheduling, and security contexts.",
  explanation: "Declared Pod containers and references are read from spec; no scheduling or readiness is observed.",
  schema: 'pod-v1.json',
})
