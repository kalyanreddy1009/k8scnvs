// SPDX-License-Identifier: AGPL-3.0-only
import type { LabelSelector, NormalizedResource, ResourceNode, ResourceRelationship } from '../model'

export interface ReferenceTarget {
  apiVersion: string
  kind: string
  namespace: string
  name: string
}

export interface ResourceReference {
  path: string
  target: ReferenceTarget
  type?: 'explicit' | 'selector' | 'inferred'
  selector?: LabelSelector
  optional?: boolean
  requiresGrant?: boolean
  label?: string
  explanation?: string
}

export interface ResourceExpansion {
  nodes: ResourceNode[]
  edges: ResourceRelationship[]
  replicas?: number
  diagnostics?: import('../model').Diagnostic[]
  truncated?: boolean
}

export interface ResourceKindModule {
  apiVersion: string
  kind: string
  summary: string
  explanation: string
  schema?: string
  references: (resource: NormalizedResource, allResources?: NormalizedResource[]) => ResourceReference[]
  expand?: (resource: NormalizedResource, allResources?: NormalizedResource[], remainingBudget?: number) => ResourceExpansion
}

interface KindConfig {
  apiVersion: string
  kind: string
  summary: string
  explanation: string
  schema?: string
  references?: ResourceKindModule['references']
  expand?: ResourceKindModule['expand']
}

export function defineKind(config: KindConfig): ResourceKindModule {
  return {
    ...config,
    references: config.references ?? (() => []),
  }
}

export function explicitReference(
  path: string,
  apiVersion: string,
  kind: string,
  name: string,
  namespace = '',
  options: Partial<Omit<ResourceReference, 'path' | 'target'>> = {},
): ResourceReference {
  return {
    path,
    target: { apiVersion, kind, namespace, name },
    type: 'explicit',
    ...options,
  }
}
