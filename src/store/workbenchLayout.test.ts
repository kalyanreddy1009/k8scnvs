// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_GRAPH_SHARE,
  MAX_GRAPH_SHARE,
  MIN_GRAPH_SHARE,
  parseSavedLayout,
  useWorkbenchLayout,
} from './workbenchLayout'

const STORAGE_KEY = 'k8scnvs-workbench'
const defaults = { editor: 'below', graphShare: { below: 62, beside: 58 } }
const initial = useWorkbenchLayout.getState()

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  localStorage.clear()
  useWorkbenchLayout.setState(initial, true)
})

describe('parseSavedLayout', () => {
  it('uses the default layout when nothing is saved', () => {
    expect(parseSavedLayout(null)).toEqual(defaults)
  })

  it('uses the default layout when the saved text is not valid JSON', () => {
    expect(parseSavedLayout('{"editor": "beside"')).toEqual(defaults)
  })

  it('uses the default layout when the saved value is JSON null', () => {
    expect(parseSavedLayout('null')).toEqual(defaults)
  })

  it('falls back to the below editor for an unknown editor value', () => {
    expect(parseSavedLayout(JSON.stringify({ editor: 'sideways' })).editor).toBe('below')
  })

  it('keeps the hidden and beside editor values it knows', () => {
    expect(parseSavedLayout(JSON.stringify({ editor: 'hidden' })).editor).toBe('hidden')
    expect(parseSavedLayout(JSON.stringify({ editor: 'beside' })).editor).toBe('beside')
  })

  it('clamps out-of-range graph shares to the minimum and maximum', () => {
    const layout = parseSavedLayout(JSON.stringify({ graphShare: { below: 10, beside: 99 } }))

    expect(MIN_GRAPH_SHARE).toBe(25)
    expect(MAX_GRAPH_SHARE).toBe(80)
    expect(layout.graphShare).toEqual({ below: 25, beside: 80 })
  })

  it('falls back to the default share for a placement whose saved share is not a number', () => {
    const layout = parseSavedLayout(JSON.stringify({ graphShare: { below: 'big', beside: null } }))

    expect(layout.graphShare).toEqual(DEFAULT_GRAPH_SHARE)
  })

  it('keeps a valid saved share for one placement and defaults the other', () => {
    const layout = parseSavedLayout(JSON.stringify({ editor: 'beside', graphShare: { beside: 40 } }))

    expect(layout).toEqual({ editor: 'beside', graphShare: { below: 62, beside: 40 } })
  })
})

describe('workbench layout store', () => {
  it('persists the chosen editor placement under the workbench key', () => {
    useWorkbenchLayout.getState().setEditor('beside')

    expect(useWorkbenchLayout.getState().editor).toBe('beside')
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!).editor).toBe('beside')
  })

  it('persists a graph share clamped to the allowed range', () => {
    useWorkbenchLayout.getState().setGraphShare('below', 90)

    expect(useWorkbenchLayout.getState().graphShare.below).toBe(MAX_GRAPH_SHARE)
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!).graphShare.below).toBe(MAX_GRAPH_SHARE)
  })

  it('reopens a hidden editor below the diagram and reports that it did', () => {
    useWorkbenchLayout.getState().setEditor('hidden')

    const reopened = useWorkbenchLayout.getState().showEditor()

    expect(reopened).toBe(true)
    expect(useWorkbenchLayout.getState().editor).toBe('below')
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!).editor).toBe('below')
  })

  it('leaves a visible editor alone and reports that nothing was reopened', () => {
    useWorkbenchLayout.getState().setEditor('beside')

    const reopened = useWorkbenchLayout.getState().showEditor()

    expect(reopened).toBe(false)
    expect(useWorkbenchLayout.getState().editor).toBe('beside')
  })
})
