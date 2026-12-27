// SPDX-License-Identifier: AGPL-3.0-only
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SimulationStep } from '../core'
import type { StepPlayback } from './useStepPlayback'
import { SimulationSteps } from './SimulationSteps'

afterEach(() => cleanup())

const steps: SimulationStep[] = [
  { id: 'desired-replicas', title: 'Desired replicas', explanation: 'Two become three.', status: 'expected', evidence: ['replicas: 3'] },
  { id: 'expected-pods', title: 'Expected Pods', explanation: 'One new Pod.', status: 'expected', evidence: ['web-2'] },
  { id: 'runtime-unknown', title: 'Runtime state', explanation: 'Not observed.', status: 'unknown', evidence: [] },
]

function playbackAt(active: number, overrides: Partial<StepPlayback> = {}): StepPlayback {
  return {
    active,
    playing: false,
    play: vi.fn(),
    pause: vi.fn(),
    next: vi.fn(),
    previous: vi.fn(),
    goTo: vi.fn(),
    ...overrides,
  }
}

describe('SimulationSteps', () => {
  it('keeps every step status, title, and explanation in the document', () => {
    render(<SimulationSteps steps={steps} playback={playbackAt(0)} />)

    expect(screen.getByText('Step 1 · expected')).toBeTruthy()
    expect(screen.getByText('Step 3 · unknown')).toBeTruthy()
    expect(screen.getByText('Not observed.')).toBeTruthy()
  })

  it('names the steps panel as a region so keyboard users can find it', () => {
    render(<SimulationSteps steps={steps} playback={playbackAt(0)} />)

    expect(screen.getByRole('region', { name: 'Simulation steps' })).toBeTruthy()
  })

  it('opens only the active step and marks it as current', () => {
    render(<SimulationSteps steps={steps} playback={playbackAt(1)} />)

    const active = screen.getByText('Step 2 · expected').closest('li')!
    expect(active.classList.contains('active')).toBe(true)
    expect(active.getAttribute('aria-current')).toBe('step')

    const openButton = within(active).getByRole('button', { name: 'Expected Pods' })
    expect(openButton.getAttribute('aria-expanded')).toBe('true')
    const body = document.getElementById(openButton.getAttribute('aria-controls')!)!
    expect(body.hasAttribute('hidden')).toBe(false)

    const other = screen.getByRole('button', { name: 'Desired replicas' })
    expect(other.getAttribute('aria-expanded')).toBe('false')
    const otherBody = document.getElementById(other.getAttribute('aria-controls')!)!
    expect(otherBody.hasAttribute('hidden')).toBe(true)
  })

  it('moves to a step when its title is pressed', () => {
    const playback = playbackAt(0)
    render(<SimulationSteps steps={steps} playback={playback} />)

    fireEvent.click(screen.getByRole('button', { name: 'Runtime state' }))

    expect(playback.goTo).toHaveBeenCalledWith(2)
  })

  it('disables previous at the first step and next at the last', () => {
    const { unmount } = render(<SimulationSteps steps={steps} playback={playbackAt(0)} />)
    expect((screen.getByRole('button', { name: 'Previous step' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Next step' }) as HTMLButtonElement).disabled).toBe(false)
    unmount()

    render(<SimulationSteps steps={steps} playback={playbackAt(2)} />)
    expect((screen.getByRole('button', { name: 'Next step' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Previous step' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('shows the position and toggles play and pause', () => {
    const playback = playbackAt(1, { playing: false })
    const { rerender } = render(<SimulationSteps steps={steps} playback={playback} />)

    expect(screen.getByText('2 of 3')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Play steps' }))
    expect(playback.play).toHaveBeenCalled()

    rerender(<SimulationSteps steps={steps} playback={playbackAt(1, { playing: true, pause: playback.pause })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Pause steps' }))
    expect(playback.pause).toHaveBeenCalled()
  })

  it('announces the step only when the user moved to it', () => {
    const playback = playbackAt(0)
    const { rerender } = render(<SimulationSteps steps={steps} playback={playback} />)
    const status = screen.getByRole('status')
    expect(status.textContent).toBe('')

    fireEvent.click(screen.getByRole('button', { name: 'Next step' }))
    rerender(<SimulationSteps steps={steps} playback={playbackAt(1)} />)
    expect(screen.getByRole('status').textContent).toBe('Expected Pods')

    rerender(<SimulationSteps steps={steps} playback={playbackAt(2, { playing: true })} />)
    expect(screen.getByRole('status').textContent).toBe('')
  })
})
