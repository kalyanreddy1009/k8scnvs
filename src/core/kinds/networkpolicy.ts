import { defineKind } from './shared'
import { networkPolicyReferences } from './references'

export const networkpolicyKind = defineKind({
  apiVersion: 'networking.k8s.io/v1',
  kind: 'NetworkPolicy',
  summary: "Pod selection and ingress/egress policy rules.",
  explanation: "NetworkPolicy shows declared selection and rules, not actual packet filtering.",
  schema: 'networkpolicy-networking-v1.json',
  references: networkPolicyReferences,
})
