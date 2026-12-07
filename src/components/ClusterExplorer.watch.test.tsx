import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  checkClusterHealth,
  disconnectCluster,
  listClusterContexts,
  snapshotCluster,
  watchCluster,
} from '../cluster/client'
import type { ClusterSnapshot, ClusterWatchEvent } from '../cluster/types'
import { ClusterExplorer } from './ClusterExplorer'

vi.mock('../cluster/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../cluster/client')>()
  return {
    ...actual,
    checkClusterHealth: vi.fn(),
    disconnectCluster: vi.fn(),
    listClusterContexts: vi.fn(),
    snapshotCluster: vi.fn(),
    watchCluster: vi.fn(),
  }
})

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

function fixtureSnapshot(): ClusterSnapshot {
  return {
    jobId: 'snapshot-job',
    status: 'complete',
    resources: [],
    warnings: [],
    provenance: {
      context: 'envtest',
      serverVersion: 'v1.37.0',
      observedAt: '2026-12-06T12:00:00Z',
      collectionStartedAt: '2026-12-06T11:59:58Z',
      collectionCompletedAt: '2026-12-06T11:59:59Z',
      resourceVersions: { 'v1/configmaps': '10' },
    },
  }
}

async function flushPromises(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

async function renderLoadedSnapshot(): Promise<void> {
  render(<ClusterExplorer theme="dark" />)
  fireEvent.change(screen.getByLabelText('Choose kubeconfig file'), {
    target: { files: [new File(['test-kubeconfig'], 'kubeconfig.yaml')] },
  })
  fireEvent.click(await screen.findByRole('button', { name: 'Read cluster snapshot' }))
  await screen.findByRole('button', { name: 'Start watch' })
  expect(snapshotCluster).toHaveBeenCalledTimes(1)
}

beforeEach(() => {
  vi.mocked(checkClusterHealth).mockResolvedValue(undefined)
  vi.mocked(disconnectCluster).mockResolvedValue(undefined)
  vi.mocked(listClusterContexts).mockResolvedValue([{ name: 'envtest', cluster: 'envtest', namespace: 'default' }])
  vi.mocked(snapshotCluster).mockResolvedValue(fixtureSnapshot())
  vi.mocked(watchCluster).mockImplementation(() => new Promise<void>(() => {}))
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('ClusterExplorer watch lifecycle serialization', () => {
  it('Refresh waits for the exact aborted watch promise before requesting a replacement snapshot', async () => {
    const firstWatch = deferred<void>()
    let firstSignal: AbortSignal | undefined
    vi.mocked(watchCluster).mockImplementationOnce((_input, _onEvent, signal) => {
      firstSignal = signal
      return firstWatch.promise
    })
    await renderLoadedSnapshot()
    fireEvent.click(screen.getByRole('button', { name: 'Start watch' }))
    await waitFor(() => expect(watchCluster).toHaveBeenCalledTimes(1))

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    expect(firstSignal?.aborted).toBe(true)
    await flushPromises()
    expect(snapshotCluster).toHaveBeenCalledTimes(1)

    await act(async () => {
      firstWatch.reject(new DOMException('cancelled', 'AbortError'))
      await firstWatch.promise.catch(() => undefined)
    })
    await waitFor(() => expect(snapshotCluster).toHaveBeenCalledTimes(2))
    await screen.findByText('Watch stopped. Start watch to update this observed snapshot.', { exact: true })
    expect(screen.queryByText('Watch ended. Last observed state is retained.', { exact: true })).not.toBeInTheDocument()
  })

  it('Stop to Start cannot create a replacement watch until aborted cleanup settles', async () => {
    const firstWatch = deferred<void>()
    vi.mocked(watchCluster).mockImplementationOnce(() => firstWatch.promise)
    await renderLoadedSnapshot()
    fireEvent.click(screen.getByRole('button', { name: 'Start watch' }))
    await waitFor(() => expect(watchCluster).toHaveBeenCalledTimes(1))

    fireEvent.click(screen.getByRole('button', { name: 'Stop watch' }))
    const start = screen.getByRole('button', { name: 'Start watch' })
    expect(start).toBeDisabled()
    fireEvent.click(start)
    await flushPromises()
    expect(watchCluster).toHaveBeenCalledTimes(1)

    await act(async () => {
      firstWatch.reject(new DOMException('cancelled', 'AbortError'))
      await firstWatch.promise.catch(() => undefined)
    })
    await waitFor(() => expect(start).toBeEnabled())
    fireEvent.click(start)
    await waitFor(() => expect(watchCluster).toHaveBeenCalledTimes(2))
    expect(screen.getByText('Watch status: starting', { exact: true })).toBeInTheDocument()
    expect(screen.queryByText('Watch ended. Last observed state is retained.', { exact: true })).not.toBeInTheDocument()
  })

  it('Disconnect locks every operation, awaits watch cleanup, and ignores late stream events', async () => {
    const firstWatch = deferred<void>()
    const disconnect = deferred<void>()
    let firstSignal: AbortSignal | undefined
    let firstOnEvent: ((event: ClusterWatchEvent) => void) | undefined
    vi.mocked(watchCluster).mockImplementationOnce((_input, onEvent, signal) => {
      firstSignal = signal
      firstOnEvent = onEvent
      return firstWatch.promise
    })
    vi.mocked(disconnectCluster).mockReturnValueOnce(disconnect.promise)
    await renderLoadedSnapshot()
    fireEvent.click(screen.getByRole('button', { name: 'Start watch' }))
    await waitFor(() => expect(watchCluster).toHaveBeenCalledTimes(1))

    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }))
    expect(firstSignal?.aborted).toBe(true)
    expect(screen.getByRole('button', { name: 'Choose kubeconfig' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Refresh snapshot' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Start watch' })).toBeDisabled()
    expect(disconnectCluster).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText('Choose kubeconfig file'), {
      target: { files: [new File(['replacement-kubeconfig'], 'replacement.yaml')] },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Refresh snapshot' }))
    fireEvent.click(screen.getByRole('button', { name: 'Start watch' }))
    await flushPromises()
    expect(listClusterContexts).toHaveBeenCalledTimes(1)
    expect(snapshotCluster).toHaveBeenCalledTimes(1)
    expect(watchCluster).toHaveBeenCalledTimes(1)

    await act(async () => {
      firstWatch.reject(new DOMException('cancelled', 'AbortError'))
      await firstWatch.promise.catch(() => undefined)
    })
    await waitFor(() => expect(disconnectCluster).toHaveBeenCalledTimes(1))
    expect(screen.getByRole('button', { name: 'Choose kubeconfig' })).toBeDisabled()

    await act(async () => {
      disconnect.resolve(undefined)
      await disconnect.promise
    })
    await screen.findByText('Disconnected. Observed state and the in-memory kubeconfig were cleared.', { exact: true })
    expect(screen.getByText('No observed snapshot', { exact: true })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Choose kubeconfig' })).toBeEnabled()

    act(() => {
      firstOnEvent?.({
        jobId: 'old-watch', type: 'BOOKMARK', observedAt: '2026-12-06T12:01:00Z',
        gvr: 'v1/configmaps', resourceVersion: '11',
      })
    })
    expect(screen.getByText('No observed snapshot', { exact: true })).toBeInTheDocument()
    expect(screen.queryByLabelText('Cluster watch controls')).not.toBeInTheDocument()
  })
})
