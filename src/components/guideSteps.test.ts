// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ResourceNode } from '../core'
import {
  GUIDE_RESET_EVENT, GUIDE_STEPS, GUIDE_STORAGE_KEY, loadProgress, markDone, nextStep, parseProgress, pickShowcaseNode, saveProgress, showGuide,
} from './guideSteps'

afterEach(() => {
  vi.restoreAllMocks()
  window.localStorage.clear()
})

const fresh = { done: [], hidden: false }

describe('parseProgress', () => {
  it('reads a valid saved progress', () => {
    expect(parseProgress('{"done":["edit","path"],"hidden":true}')).toEqual({ done: ['edit', 'path'], hidden: true })
  })

  it('starts fresh when nothing is saved', () => {
    expect(parseProgress(null)).toEqual(fresh)
    expect(parseProgress(undefined)).toEqual(fresh)
  })

  it('starts fresh on bad JSON', () => {
    expect(parseProgress('{not json')).toEqual(fresh)
    expect(parseProgress('')).toEqual(fresh)
  })

  it.each([
    ['a number', '42'],
    ['null', 'null'],
    ['an array', '[]'],
    ['a string', '"edit"'],
  ])('starts fresh when the value is %s', (_label, text) => {
    expect(parseProgress(text)).toEqual(fresh)
  })

  it.each([
    ['done is missing', '{"hidden":false}'],
    ['done is not an array', '{"done":"edit","hidden":false}'],
    ['hidden is missing', '{"done":[]}'],
    ['hidden is not a boolean', '{"done":[],"hidden":"yes"}'],
  ])('starts fresh when %s', (_label, text) => {
    expect(parseProgress(text)).toEqual(fresh)
  })

  it('starts fresh when a step id is unknown', () => {
    expect(parseProgress('{"done":["edit","dance"],"hidden":true}')).toEqual(fresh)
  })

  it('starts fresh when a step id is repeated', () => {
    expect(parseProgress('{"done":["edit","edit"],"hidden":false}')).toEqual(fresh)
  })

  it('starts fresh when a step id is not a string', () => {
    expect(parseProgress('{"done":[1],"hidden":false}')).toEqual(fresh)
  })
})

describe('nextStep', () => {
  it('gives the first step in order when nothing is done', () => {
    expect(nextStep(fresh)?.id).toBe('edit')
  })

  it('skips done steps whatever order they were done in', () => {
    expect(nextStep({ done: ['edit', 'path'], hidden: false })?.id).toBe('simulate')
    expect(nextStep({ done: ['import', 'simulate'], hidden: false })?.id).toBe('edit')
  })

  it('gives null when every step is done', () => {
    expect(nextStep({ done: GUIDE_STEPS.map((step) => step.id), hidden: false })).toBeNull()
  })

  it('ignores hidden when choosing the step', () => {
    expect(nextStep({ done: [], hidden: true })?.id).toBe('edit')
  })
})

describe('markDone', () => {
  it('adds a step once', () => {
    const once = markDone(fresh, 'path')
    expect(once).toEqual({ done: ['path'], hidden: false })
    expect(markDone(once, 'edit')).toEqual({ done: ['path', 'edit'], hidden: false })
  })

  it('returns the same object when the step is already done', () => {
    const progress = { done: ['path' as const], hidden: true }
    expect(markDone(progress, 'path')).toBe(progress)
  })

  it('does not change the object it was given', () => {
    const progress = { done: [] as const, hidden: false }
    markDone(progress as never, 'edit')
    expect(progress.done).toHaveLength(0)
  })
})

describe('saved progress', () => {
  it('round-trips through localStorage under the guide key', () => {
    saveProgress({ done: ['import'], hidden: true })
    expect(window.localStorage.getItem(GUIDE_STORAGE_KEY)).toBe('{"done":["import"],"hidden":true}')
    expect(loadProgress()).toEqual({ done: ['import'], hidden: true })
  })

  it('starts fresh when storage cannot be read', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new DOMException('blocked', 'SecurityError') })
    expect(loadProgress()).toEqual(fresh)
  })

  it('keeps working when storage cannot be written', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError') })
    expect(() => saveProgress({ done: ['edit'], hidden: false })).not.toThrow()
  })

  it('brings the guide back and tells a mounted guide to re-read', () => {
    window.localStorage.setItem(GUIDE_STORAGE_KEY, '{"done":["edit","path","simulate","import"],"hidden":true}')
    const heard = vi.fn()
    window.addEventListener(GUIDE_RESET_EVENT, heard)
    showGuide()
    window.removeEventListener(GUIDE_RESET_EVENT, heard)
    expect(loadProgress()).toEqual(fresh)
    expect(heard).toHaveBeenCalledTimes(1)
  })
})

describe('pickShowcaseNode', () => {
  const node = (id: string, kind: string, category: ResourceNode['category']) => ({ id, kind, category } as ResourceNode)

  it('prefers a Service', () => {
    const picked = pickShowcaseNode([node('pod', 'Pod', 'workload'), node('svc', 'Service', 'network'), node('dep', 'Deployment', 'workload')])
    expect(picked?.id).toBe('svc')
  })

  it('falls back to a workload when there is no Service', () => {
    expect(pickShowcaseNode([node('cm', 'ConfigMap', 'configuration'), node('dep', 'Deployment', 'workload')])?.id).toBe('dep')
  })

  it('falls back to the first node', () => {
    expect(pickShowcaseNode([node('cm', 'ConfigMap', 'configuration'), node('sec', 'Secret', 'security')])?.id).toBe('cm')
  })

  it('gives null for an empty graph', () => {
    expect(pickShowcaseNode([])).toBeNull()
  })
})
