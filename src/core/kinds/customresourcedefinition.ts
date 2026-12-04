import { defineKind } from './shared'

export const customresourcedefinitionKind = defineKind({
  apiVersion: 'apiextensions.k8s.io/v1',
  kind: 'CustomResourceDefinition',
  summary: "Custom resource group, kind, scope, and names.",
  explanation: "CRDs describe custom kinds; no schema is invented when upstream strict schema is unavailable.",
})
