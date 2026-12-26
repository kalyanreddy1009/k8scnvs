// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { arrivals, diagramArrivals, idsOfDiagram, isLaidOut, mergeArrivals, NO_ARRIVALS, pruneArrivals } from './graphArrivals'

const diagram = (nodes: string[], edges: string[] = []) => ({
  nodes: nodes.map((id) => ({ id })),
  edges: edges.map((id) => ({ id })),
})
const ids = (count: number) => Array.from({ length: count }, (_, index) => `n${index}`)
const batch = (nodes: string[], edges: string[] = []) => ({
  nodes: new Map(nodes.map((id, order) => [id, order])),
  edges: new Map(edges.map((id, order) => [id, order])),
})

describe('isLaidOut', () => {
  it('waits until every card has its place', () => {
    const graph = diagram(['a', 'b'])

    expect(isLaidOut(graph, [{ id: 'a' }])).toBe(false)
    expect(isLaidOut(graph, [{ id: 'b' }, { id: 'a' }, { id: 'left over' }])).toBe(true)
  })
})

describe('arrivals', () => {
  it('counts every id as new for the first diagram', () => {
    expect([...arrivals(null, ['a', 'b'])]).toEqual([['a', 0], ['b', 1]])
  })

  it('numbers only the new ids, in the order given', () => {
    expect([...arrivals(new Set(['b']), ['a', 'b', 'c'])]).toEqual([['a', 0], ['c', 1]])
  })

  it('animates up to the limit and nothing beyond it', () => {
    expect(arrivals(null, ids(40)).size).toBe(40)
    expect(arrivals(null, ids(41)).size).toBe(0)
    expect(arrivals(new Set(ids(10)), ids(50)).size).toBe(40)
    expect(arrivals(null, ['a', 'b'], 1).size).toBe(0)
  })
})

describe('diagramArrivals', () => {
  it('raises the cards of a first diagram but draws none of its links', () => {
    const result = diagramArrivals(null, diagram(['a', 'b'], ['ab']))

    expect([...result.nodes.keys()]).toEqual(['a', 'b'])
    expect(result.edges.size).toBe(0)
  })

  it('reports only what the diagram shown before did not have', () => {
    const result = diagramArrivals(idsOfDiagram(diagram(['a', 'b'])), diagram(['a', 'b', 'c'], ['ac']))

    expect([...result.nodes.keys()]).toEqual(['c'])
    expect([...result.edges.keys()]).toEqual(['ac'])
  })

  it('is the one shared empty result when nothing is new', () => {
    const shown = idsOfDiagram(diagram(['a'], ['aa']))

    expect(diagramArrivals(shown, diagram(['a'], ['aa']))).toBe(NO_ARRIVALS)
    expect(diagramArrivals(shown, diagram([]))).toBe(NO_ARRIVALS)
  })
})

describe('pruneArrivals and mergeArrivals', () => {
  it('keeps the same object while everything in it is still there', () => {
    const arriving = batch(['a'], ['ab'])

    expect(pruneArrivals(arriving, diagram(['a', 'b'], ['ab']))).toBe(arriving)
  })

  it('drops what was removed, without changing the original', () => {
    const arriving = batch(['a', 'b'])

    expect([...pruneArrivals(arriving, diagram(['a'])).nodes.keys()]).toEqual(['a'])
    expect(arriving.nodes.size).toBe(2)
    expect(pruneArrivals(arriving, diagram([]))).toBe(NO_ARRIVALS)
  })

  it('joins the batches that are still arriving', () => {
    const only = batch(['a'])

    expect(mergeArrivals([])).toBe(NO_ARRIVALS)
    expect(mergeArrivals([only])).toBe(only)
    expect([...mergeArrivals([only, batch(['c'], ['ac'])]).nodes.keys()]).toEqual(['a', 'c'])
  })
})
