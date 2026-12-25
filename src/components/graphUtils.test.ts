// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vitest'
import type { ResourceNode, ResourceRelationship } from '../core'
import {
  applyDraggedPositions,
  edgeLabelSlots,
  orderResourceNodes,
  mergeGraphLayouts,
  planGraphLayout,
  relationshipTypes,
  initialLayoutCommitEnds,
  rememberByObject,
} from './graphUtils'

function resource(id: string, kind = 'Pod', name = id): ResourceNode {
  return {
    id,
    kind,
    name,
    namespace: 'shop',
    scope: 'namespaced',
    category: 'workload',
    provenance: 'expected',
    labels: {},
    containers: [],
    synthetic: true,
  }
}

function relationship(id: string, type: ResourceRelationship['type'] = 'selector'): ResourceRelationship {
  return { id, source: 'service', target: id, type, label: type, explanation: type }
}

describe('incremental graph layout', () => {
  it('preserves existing positions and lays out only new nodes without a full reset', () => {
    const current = [resource('pod-1'), resource('pod-2')]
    const result = planGraphLayout(
      [{ id: 'pod-1', position: { x: 140, y: 88 } }],
      current,
      false,
    )

    expect(result.fullLayout).toBe(false)
    expect(result.newResourceIds).toEqual(['pod-2'])
    expect(result.positions.get('pod-1')).toEqual({ x: 140, y: 88 })
  })

  it('uses full layout on first load, import, or explicit Auto layout', () => {
    const result = planGraphLayout(
      [{ id: 'pod-1', position: { x: 140, y: 88 } }],
      [resource('pod-1'), resource('pod-2')],
      true,
    )
    expect(result.fullLayout).toBe(true)
    expect(result.newResourceIds).toEqual(['pod-1', 'pod-2'])
    expect(result.positions.size).toBe(0)
  })
})

describe('large layout commit scheduling', () => {
  it('uses chunks of 40 cards without a redundant full commit', () => {
    expect(initialLayoutCommitEnds(500)).toEqual([40, 80, 120, 160, 200, 240, 280, 320, 360, 400, 440, 480, 500])
    expect(initialLayoutCommitEnds(201)).toEqual([40, 80, 120, 160, 200, 201])
    expect(initialLayoutCommitEnds(200)).toEqual([])
  })
})

describe('drags during a pending layout', () => {
  it('keeps dragged positions and leaves other laid-out nodes unchanged', () => {
    const nodes = [{ id: 'a', position: { x: 0, y: 0 } }, { id: 'b', position: { x: 5, y: 5 } }]
    const result = applyDraggedPositions(nodes, new Map([['a', { x: 90, y: 40 }], ['gone', { x: 1, y: 1 }]]))
    expect(result).toEqual([{ id: 'a', position: { x: 90, y: 40 } }, { id: 'b', position: { x: 5, y: 5 } }])
    expect(nodes[0]!.position).toEqual({ x: 0, y: 0 })
  })
})

describe('filtered layout preservation', () => {
  it('keeps dragged positions for resources hidden by the current view', () => {
    expect(mergeGraphLayouts(
      { service: { x: 480, y: 320 }, pod: { x: 20, y: 40 } },
      { pod: { x: 20, y: 40 } },
    )).toEqual({ service: { x: 480, y: 320 }, pod: { x: 20, y: 40 } })
  })
})

describe('ordering, labels, and legend', () => {
  it('orders Pods numerically from 1 through N', () => {
    const ordered = orderResourceNodes([
      resource('pod-10', 'Pod', 'web · expected Pod 10'),
      resource('pod-2', 'Pod', 'web · expected Pod 2'),
      resource('pod-1', 'Pod', 'web · expected Pod 1'),
    ])
    expect(ordered.map((node) => node.name)).toEqual([
      'web · expected Pod 1',
      'web · expected Pod 2',
      'web · expected Pod 10',
    ])
  })

  it('labels a fan-out from one resource once, on its middle edge', () => {
    const slots = edgeLabelSlots(['edge-1', 'edge-2', 'edge-3'].map((id) => ({ ...relationship(id), target: `pod-${id}` })))
    expect([...slots]).toEqual([['edge-2', 0]])
  })

  it('stacks the labels of different relationships that reach the same resource', () => {
    const slots = edgeLabelSlots([
      { ...relationship('edge-1'), source: 'service', target: 'pod', label: 'selects app=web' },
      { ...relationship('edge-2'), source: 'replica-set', target: 'pod', label: 'expects 3 Pods' },
    ])
    expect(slots.get('edge-1')).toBe(0)
    expect(slots.get('edge-2')).toBe(1)
  })

  it('includes every displayed relationship type in the legend', () => {
    expect(relationshipTypes([
      relationship('edge-1', 'selector'),
      relationship('edge-2', 'inferred'),
      relationship('edge-3', 'selector'),
    ])).toEqual(['inferred', 'selector'])
  })
})

describe('rememberByObject', () => {
  it('computes once per object and returns the same result for it', () => {
    const compute = vi.fn((node: { id: string }) => ({ label: node.id }))
    const remembered = rememberByObject(compute)
    const node = { id: 'web' }

    expect(remembered(node)).toBe(remembered(node))
    expect(remembered({ id: 'web' })).not.toBe(remembered(node))
    expect(compute).toHaveBeenCalledTimes(2)
  })
})
