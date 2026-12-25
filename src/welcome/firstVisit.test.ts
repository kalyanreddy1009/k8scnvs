// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isFirstVisit, rememberWelcome, WELCOMED_KEY } from './firstVisit'

const databases = (...names: string[]) => ({ databases: async () => names.map((name) => ({ name, version: 1 })) })

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('indexedDB', databases())
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('isFirstVisit', () => {
  it('is true once, and never again in the same browser', async () => {
    localStorage.setItem('someone-elses-setting', '1')
    expect(await isFirstVisit()).toBe(true)
    expect(localStorage.getItem(WELCOMED_KEY)).toBe('1')
    expect(await isFirstVisit()).toBe(false)
  })

  it('is false for someone who came to the welcome page directly', async () => {
    rememberWelcome()
    expect(await isFirstVisit()).toBe(false)
  })

  it.each(['k8scnvs-theme', 'kubecanvas-theme', 'kubecanvas-learning-v1:pods'])('is false when %s is saved', async (key) => {
    localStorage.setItem(key, 'x')
    expect(await isFirstVisit()).toBe(false)
  })

  it.each(['k8scnvs-projects', 'kubecanvas-projects'])('is false when the %s database exists', async (name) => {
    vi.stubGlobal('indexedDB', databases('other', name))
    expect(await isFirstVisit()).toBe(false)
  })

  it('is false when the browser cannot list its databases', async () => {
    vi.stubGlobal('indexedDB', {})
    expect(await isFirstVisit()).toBe(false)
  })

  it('is false when the browser never answers, so damaged storage cannot leave a blank page', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('indexedDB', { databases: () => new Promise(() => {}) })
    const answer = isFirstVisit()
    await vi.runAllTimersAsync()
    expect(await answer).toBe(false)
    expect(localStorage.getItem(WELCOMED_KEY)).toBeNull()
  })

  it('is false when storage is blocked, so nobody is sent to the welcome page over and over', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('blocked') })
    expect(await isFirstVisit()).toBe(false)
  })
})
