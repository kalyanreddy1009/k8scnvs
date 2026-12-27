// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { connectedPath } from './connectedPath'

const link = (source: string, target: string) => ({ id: `${source}>${target}`, source, target })
const shop = [link('ingress', 'service'), link('service', 'pod-1'), link('service', 'pod-2'), link('deployment', 'set'), link('set', 'pod-1'), link('set', 'pod-2'), link('metrics', 'pod-1')]

describe('connectedPath', () => {
  it('orders what leads to a resource and what it leads to', () => {
    const { nodes, edges } = connectedPath(shop, 'service')
    expect(Object.fromEntries(nodes)).toEqual({ ingress: 0, service: 1, 'pod-1': 2, 'pod-2': 2 })
    expect(Object.fromEntries(edges)).toEqual({ 'ingress>service': 0, 'service>pod-1': 1, 'service>pod-2': 1 })
  })

  it('starts every branch at its own distance from the chosen resource', () => {
    const { nodes, edges } = connectedPath(shop, 'pod-1')
    expect(Object.fromEntries(nodes)).toEqual({ ingress: 0, deployment: 0, service: 1, set: 1, metrics: 1, 'pod-1': 2 })
    expect(edges.get('metrics>pod-1')).toBe(1)
    expect(edges.has('service>pod-2')).toBe(false)
  })

  it('ends on resources that point at each other', () => {
    const { nodes, edges } = connectedPath([link('a', 'b'), link('b', 'a'), link('b', 'b')], 'a')
    expect([...nodes.keys()].sort()).toEqual(['a', 'b'])
    expect(edges.size).toBe(3)
  })

  it('is only the resource itself when nothing is connected, and empty without one', () => {
    expect([...connectedPath(shop, 'alone').nodes]).toEqual([['alone', 0]])
    expect(connectedPath(shop, null).nodes.size).toBe(0)
  })

  it('follows a chain of ten thousand links', () => {
    const chain = Array.from({ length: 10_000 }, (_, index) => link(`n${index}`, `n${index + 1}`))
    expect(connectedPath(chain, 'n5000').nodes.get('n10000')).toBe(10_000)
  })
})
