// SPDX-License-Identifier: AGPL-3.0-only
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { ConfigurationChangeSummary } from '../core'
import { useWorkspaceStore } from '../store/workspace'
import { ChangeSummaryStatus } from './ChangeSummaryStatus'

const initialState = useWorkspaceStore.getState()

function summary(overrides: Partial<ConfigurationChangeSummary> = {}): ConfigurationChangeSummary {
  return {
    headline: 'Scaled storefront to 5 replicas',
    details: ['Deployment storefront: replicas 3 to 5', 'Service storefront: unchanged'],
    addedNodeIds: [],
    removedNodeIds: [],
    modifiedNodeIds: ['deployment-storefront'],
    addedEdgeIds: [],
    removedEdgeIds: [],
    ...overrides,
  }
}

const setSummary = (value: ConfigurationChangeSummary | null) => {
  act(() => useWorkspaceStore.setState({ changeSummary: value }))
}

afterEach(() => {
  cleanup()
  useWorkspaceStore.setState(initialState, true)
})

describe('ChangeSummaryStatus', () => {
  it('renders nothing when there is no change summary', () => {
    render(<ChangeSummaryStatus />)

    expect(screen.queryByRole('status', { name: 'What changed' })).toBeNull()
  })

  it('shows the headline and the number of details to review', () => {
    setSummary(summary())

    render(<ChangeSummaryStatus />)

    expect(screen.getByRole('status', { name: 'What changed' })).toBeTruthy()
    expect(screen.getByText('Scaled storefront to 5 replicas')).toBeTruthy()
    expect(screen.getByText('Review changes (2)')).toBeTruthy()
  })

  it('renders nothing when the summary has no details and no removed relationships', () => {
    setSummary(summary({ details: [], removedEdgeIds: [] }))

    render(<ChangeSummaryStatus />)

    expect(screen.queryByRole('status', { name: 'What changed' })).toBeNull()
  })

  it('hides the summary when it is dismissed', () => {
    setSummary(summary())
    render(<ChangeSummaryStatus />)

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss what changed' }))

    expect(screen.queryByRole('status', { name: 'What changed' })).toBeNull()
  })

  it('shows again when a new summary arrives after a dismissal', () => {
    setSummary(summary())
    render(<ChangeSummaryStatus />)
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss what changed' }))

    setSummary(summary({ headline: 'Removed the cache relationship' }))

    expect(screen.getByText('Removed the cache relationship')).toBeTruthy()
    expect(screen.queryByText('Scaled storefront to 5 replicas')).toBeNull()
  })
})
