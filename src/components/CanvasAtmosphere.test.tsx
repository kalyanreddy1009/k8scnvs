// SPDX-License-Identifier: AGPL-3.0-only
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useWorkspaceStore } from '../store/workspace'
import type { Diagnostic } from '../core'
import { CanvasAtmosphere } from './CanvasAtmosphere'

const initial = useWorkspaceStore.getState()
const diagnostic = (severity: Diagnostic['severity']): Diagnostic => ({ id: severity, severity, message: severity })
const report = (...severities: Diagnostic['severity'][]) =>
  act(() => useWorkspaceStore.setState({ schemaDiagnostics: severities.map(diagnostic) }))

beforeEach(() => useWorkspaceStore.setState({ currentAnalysis: null, schemaDiagnostics: [] }))
afterEach(() => {
  cleanup()
  useWorkspaceStore.setState(initial, true)
})

const show = () => {
  const { container } = render(<CanvasAtmosphere />)
  return {
    scene: () => container.querySelector('.canvas-atmosphere')!,
    stills: () => [...container.querySelectorAll('img')].map((image) => image.getAttribute('src')),
  }
}

describe('CanvasAtmosphere', () => {
  it('is calm scenery, hidden from assistive technology, with only the calm still', () => {
    const view = show()

    expect(view.scene().getAttribute('data-weather')).toBe('calm')
    expect(view.scene().getAttribute('aria-hidden')).toBe('true')
    expect(view.stills()).toHaveLength(1)
    expect(view.stills()[0]).toContain('plate-000')
  })

  it('stays calm for warnings', () => {
    const view = show()

    report('warning', 'info')

    expect(view.scene().getAttribute('data-weather')).toBe('calm')
  })

  it('turns to fault for a schema error and keeps the fault still for the way back', () => {
    const view = show()

    report('error')
    expect(view.scene().getAttribute('data-weather')).toBe('fault')
    expect(view.stills()[1]).toContain('plate-050')

    report()
    expect(view.scene().getAttribute('data-weather')).toBe('calm')
    expect(view.stills()).toHaveLength(2)
  })

  it.each(['diagnostics', 'graph'] as const)('sees an error from the analysis %s', (where) => {
    const errors = [diagnostic('error')]
    useWorkspaceStore.setState({
      currentAnalysis: {
        valid: false, resources: [], documents: [],
        diagnostics: where === 'diagnostics' ? errors : [],
        graph: { nodes: [], edges: [], diagnostics: where === 'graph' ? errors : [] },
      },
    })

    expect(show().scene().getAttribute('data-weather')).toBe('fault')
  })
})
