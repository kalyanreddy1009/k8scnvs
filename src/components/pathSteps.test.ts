// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import type { ResourceNode } from '../core'
import { pathSteps } from './pathSteps'

const resource = (id: string, kind: string, name = id, memberCount?: number) =>
  ({ id, kind, name, memberCount }) as ResourceNode

describe('pathSteps', () => {
  it('names the chosen card with its kind in front', () => {
    const nodes = [resource('web', 'Service', 'storefront')]
    expect(pathSteps(nodes, new Map([['web', 0]]), 'web')).toEqual(['Service storefront'])
  })

  it('does not repeat the kind when the name already has it', () => {
    const nodes = [resource('pod', 'Pod', 'storefront · expected Pod 1')]
    expect(pathSteps(nodes, new Map([['pod', 0]]), 'pod')).toEqual(['storefront · Pod 1'])
  })

  it('names the cards before the chosen one by kind only, furthest first, with counts', () => {
    const nodes = [
      resource('deploy', 'Deployment', 'storefront'),
      resource('svc', 'Service', 'storefront'),
      resource('rs', 'ReplicaSet', 'storefront-7f'),
      resource('pod', 'Pod', 'storefront · expected Pod 1'),
    ]
    const order = new Map([['deploy', 0], ['svc', 1], ['rs', 1], ['pod', 2]])
    expect(pathSteps(nodes, order, 'pod')).toEqual(['Deployment, Service, ReplicaSet', 'storefront · Pod 1'])
  })

  it('counts several cards of one kind before the chosen one in the plural', () => {
    const nodes = [resource('a', 'Ingress'), resource('b', 'Ingress'), resource('svc', 'Service', 'web')]
    const order = new Map([['a', 0], ['b', 0], ['svc', 1]])
    expect(pathSteps(nodes, order, 'svc')).toEqual(['2 Ingresses', 'Service web'])
  })

  it('shortens more than four kinds before the chosen card', () => {
    const kinds = ['Ingress', 'Service', 'Deployment', 'ReplicaSet', 'StatefulSet']
    const nodes = [...kinds.map((kind, index) => resource(`k${index}`, kind)), resource('pod', 'Pod', 'p')]
    const order = new Map([...kinds.map((_, index): [string, number] => [`k${index}`, index]), ['pod', 5]])
    expect(pathSteps(nodes, order, 'pod')).toEqual(['Ingress, Service, Deployment and 2 more kinds', 'Pod p'])
  })

  it('names the cards after the chosen one by kind and count, joined with commas', () => {
    const nodes = [resource('deploy', 'Deployment', 'storefront'), resource('rs', 'ReplicaSet', 'x'), resource('group', 'PodGroup', 'pods', 3)]
    const order = new Map([['deploy', 0], ['rs', 1], ['group', 2]])
    expect(pathSteps(nodes, order, 'deploy')).toEqual(['Deployment storefront', 'ReplicaSet', '3 Pods'])
  })

  it('pluralises kinds that do not take a plain s', () => {
    const nodes = [resource('web', 'Service', 'web'), resource('a', 'Ingress'), resource('b', 'Ingress'), resource('c', 'NetworkPolicy'), resource('d', 'NetworkPolicy')]
    const order = new Map([['web', 0], ['a', 1], ['b', 1], ['c', 2], ['d', 2]])
    expect(pathSteps(nodes, order, 'web')).toEqual(['Service web', '2 Ingresses', '2 NetworkPolicies'])
  })

  it('counts a PodGroup by its members as Pods', () => {
    const nodes = [resource('svc', 'Service', 'web'), resource('group', 'PodGroup', 'pods', 3)]
    expect(pathSteps(nodes, new Map([['svc', 0], ['group', 1]]), 'svc')).toEqual(['Service web', '3 Pods'])
  })

  it('joins several kinds in one step with commas', () => {
    const nodes = [resource('ing', 'Ingress', 'edge'), resource('svc', 'Service', 'web'), resource('a', 'ConfigMap', 'cfg'), resource('b', 'Secret', 'sec')]
    const order = new Map([['ing', 0], ['svc', 1], ['a', 2], ['b', 2]])
    expect(pathSteps(nodes, order, 'svc')).toEqual(['Ingress', 'Service web', 'ConfigMap, Secret'])
  })

  it('shortens a long path after the chosen card to its first three steps, an ellipsis, and its last two', () => {
    const nodes = Array.from({ length: 8 }, (_, index) => resource(`step${index}`, 'Pod'))
    const order = new Map(nodes.map((node, index) => [node.id, index]))
    expect(pathSteps(nodes, order, 'step0')).toEqual([
      'Pod step0', 'Pod', 'Pod', 'Pod', '…', 'Pod', 'Pod',
    ])
  })

  it('returns nothing when the chosen card is not on the path', () => {
    expect(pathSteps([resource('a', 'Pod')], new Map(), 'a')).toEqual([])
  })
})
