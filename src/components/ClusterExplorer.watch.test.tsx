// SPDX-License-Identifier: AGPL-3.0-only
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  checkClusterHealth,
  disconnectCluster,
  listClusterContexts,
  prepareCloudExec,
  snapshotCluster,
  watchCluster,
} from '../cluster/client'
import { ClusterError } from '../cluster/types'
import type { CloudExecPlan, ClusterSnapshot, ClusterWatchEvent } from '../cluster/types'
import { ClusterExplorer } from './ClusterExplorer'

vi.mock('../cluster/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../cluster/client')>()
  return {
    ...actual,
    checkClusterHealth: vi.fn(),
    disconnectCluster: vi.fn(),
    listClusterContexts: vi.fn(),
    prepareCloudExec: vi.fn(),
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

beforeAll(() => {
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true } },
    close: { configurable: true, value(this: HTMLDialogElement) { this.open = false; this.dispatchEvent(new Event('close')) } },
  })
})

beforeEach(() => {
  vi.mocked(checkClusterHealth).mockResolvedValue(undefined)
  vi.mocked(disconnectCluster).mockResolvedValue(undefined)
  vi.mocked(listClusterContexts).mockResolvedValue([{ name: 'envtest', cluster: 'envtest', namespace: 'default' }])
  vi.mocked(prepareCloudExec).mockResolvedValue({ contexts: [], plans: [] })
  vi.mocked(snapshotCluster).mockResolvedValue(fixtureSnapshot())
  vi.mocked(watchCluster).mockImplementation(() => new Promise<void>(() => {}))
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('ClusterExplorer watch lifecycle serialization', () => {
  it('says what could not be read, next to the warning code', async () => {
    vi.mocked(snapshotCluster).mockResolvedValue({
      ...fixtureSnapshot(),
      warnings: [{ code: 'ACCESS_DENIED', message: 'the supplied identity is not allowed to list clusterroles' }],
    })
    await renderLoadedSnapshot()

    expect(screen.getByText(/not allowed to list clusterroles/)).toHaveTextContent('ACCESS_DENIED')
  })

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

describe('ClusterExplorer cloud exec confirmation', () => {
  it('requires the exact command per context and reuses it only for that connection watch', async () => {
    const plans: CloudExecPlan[] = [
      { provider: 'gke', context: '__proto__', server: 'https://gke.example', resolvedCommand: 'C:\\approved\\gke.exe', args: ['--use_application_default_credentials'] },
      { provider: 'eks', context: 'constructor', server: 'https://eks.example', resolvedCommand: 'C:\\approved\\aws.exe', args: ['eks', 'get-token', '--cluster-name', 'demo'] },
    ]
    vi.mocked(listClusterContexts).mockRejectedValue(new ClusterError('INVALID_KUBECONFIG', 'exec rejected', false))
    vi.mocked(prepareCloudExec).mockResolvedValue({
      contexts: [
        { name: '__proto__', cluster: 'gke', namespace: 'default' },
        { name: 'constructor', cluster: 'eks', namespace: 'default' },
      ],
      plans,
    })

    render(<ClusterExplorer theme="dark" />)
    fireEvent.change(screen.getByLabelText('Choose kubeconfig file'), {
      target: { files: [new File(['cloud-kubeconfig'], 'cloud.yaml')] },
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Read cluster snapshot' }))
    const firstDialog = await screen.findByRole('dialog', { name: 'Confirm cloud credential plugin' })
    expect(within(firstDialog).getByText('C:\\approved\\gke.exe')).toBeInTheDocument()
    expect(within(firstDialog).getByText('https://gke.example')).toBeInTheDocument()
    expect(within(firstDialog).getByText('--use_application_default_credentials')).toBeInTheDocument()
    expect(snapshotCluster).not.toHaveBeenCalled()

    fireEvent.click(within(firstDialog).getByRole('button', { name: 'Cancel cloud exec' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Confirm cloud credential plugin' })).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Read cluster snapshot' })).toHaveFocus()
    expect(snapshotCluster).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Read cluster snapshot' }))
    const confirmed = await screen.findByRole('dialog', { name: 'Confirm cloud credential plugin' })
    fireEvent.click(within(confirmed).getByRole('button', { name: 'Confirm and read snapshot' }))
    await screen.findByRole('button', { name: 'Start watch' })
    expect(snapshotCluster).toHaveBeenCalledTimes(1)
    expect(vi.mocked(snapshotCluster).mock.calls[0]?.[0].cloudExecConfirmation).toEqual(plans[0])

    fireEvent.change(screen.getByLabelText('Context'), { target: { value: 'constructor' } })
    fireEvent.click(screen.getByRole('button', { name: 'Read cluster snapshot' }))
    const secondDialog = await screen.findByRole('dialog', { name: 'Confirm cloud credential plugin' })
    expect(within(secondDialog).getByText('C:\\approved\\aws.exe')).toBeInTheDocument()
    expect(within(secondDialog).getByText('https://eks.example')).toBeInTheDocument()
    expect(snapshotCluster).toHaveBeenCalledTimes(1)
    fireEvent.click(within(secondDialog).getByRole('button', { name: 'Confirm and read snapshot' }))
    await waitFor(() => expect(snapshotCluster).toHaveBeenCalledTimes(2))
    expect(vi.mocked(snapshotCluster).mock.calls[1]?.[0].cloudExecConfirmation).toEqual(plans[1])

    fireEvent.click(await screen.findByRole('button', { name: 'Start watch' }))
    await waitFor(() => expect(watchCluster).toHaveBeenCalledTimes(1))
    expect(vi.mocked(watchCluster).mock.calls[0]?.[0].cloudExecConfirmation).toEqual(plans[1])
    expect(prepareCloudExec).toHaveBeenCalledTimes(1)
    expect(prepareCloudExec).toHaveBeenCalledWith('cloud-kubeconfig')
  })

  it.each(['__proto__', 'constructor', 'toString'])('ordinary context %s does not inherit a cloud confirmation', async (contextName) => {
    vi.mocked(listClusterContexts).mockResolvedValue([{ name: contextName, cluster: 'cluster', namespace: 'default' }])
    render(<ClusterExplorer theme="dark" />)
    fireEvent.change(screen.getByLabelText('Choose kubeconfig file'), {
      target: { files: [new File(['ordinary-kubeconfig'], 'ordinary.yaml')] },
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Read cluster snapshot' }))
    await screen.findByRole('button', { name: 'Start watch' })
    expect(snapshotCluster).toHaveBeenCalledTimes(1)
    expect(vi.mocked(snapshotCluster).mock.calls[0]?.[0].cloudExecConfirmation).toBeUndefined()
    expect(prepareCloudExec).not.toHaveBeenCalled()
  })

  async function renderConfirmedCloud(plan: CloudExecPlan): Promise<void> {
    vi.mocked(listClusterContexts).mockRejectedValue(new ClusterError('INVALID_KUBECONFIG', 'exec rejected', false))
    vi.mocked(prepareCloudExec).mockResolvedValueOnce({
      contexts: [{ name: plan.context, cluster: 'cluster', namespace: 'default' }],
      plans: [plan],
    })
    render(<ClusterExplorer theme="dark" />)
    fireEvent.change(screen.getByLabelText('Choose kubeconfig file'), {
      target: { files: [new File(['cloud-kubeconfig'], 'cloud.yaml')] },
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Read cluster snapshot' }))
    const dialog = await screen.findByRole('dialog', { name: 'Confirm cloud credential plugin' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm and read snapshot' }))
    await screen.findByRole('button', { name: 'Start watch' })
    expect(snapshotCluster).toHaveBeenCalledTimes(1)
  }

  it('prepares a fresh command after a snapshot-origin confirmation mismatch', async () => {
    const stale: CloudExecPlan = { provider: 'gke', context: '__proto__', server: 'https://gke.example', resolvedCommand: 'C:\\approved\\old.exe', args: ['--use_application_default_credentials'] }
    const fresh: CloudExecPlan = { ...stale, resolvedCommand: 'C:\\approved\\fresh.exe' }
    await renderConfirmedCloud(stale)
    vi.mocked(prepareCloudExec).mockResolvedValueOnce({
      contexts: [{ name: stale.context, cluster: 'cluster', namespace: 'default' }],
      plans: [fresh],
    })
    vi.mocked(snapshotCluster).mockRejectedValueOnce(new ClusterError('CLOUD_EXEC_REQUIRED', 'stale', false))

    fireEvent.click(screen.getByRole('button', { name: 'Refresh snapshot' }))
    const dialog = await screen.findByRole('dialog', { name: 'Confirm cloud credential plugin' })
    expect(within(dialog).getByText('C:\\approved\\fresh.exe')).toBeInTheDocument()
    expect(snapshotCluster).toHaveBeenCalledTimes(2)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm and read snapshot' }))
    await waitFor(() => expect(snapshotCluster).toHaveBeenCalledTimes(3))
    expect(vi.mocked(snapshotCluster).mock.calls[2]?.[0].cloudExecConfirmation).toEqual(fresh)
    expect(prepareCloudExec).toHaveBeenCalledTimes(2)
    expect(prepareCloudExec).toHaveBeenLastCalledWith('cloud-kubeconfig', stale.context)
  })

  it('prepares a fresh command after a watch-origin confirmation mismatch', async () => {
    const stale: CloudExecPlan = { provider: 'gke', context: 'constructor', server: 'https://eks.example', resolvedCommand: 'C:\\approved\\old.exe', args: ['--use_application_default_credentials'] }
    const fresh: CloudExecPlan = { ...stale, resolvedCommand: 'C:\\approved\\fresh.exe' }
    await renderConfirmedCloud(stale)
    vi.mocked(prepareCloudExec).mockResolvedValueOnce({
      contexts: [{ name: stale.context, cluster: 'cluster', namespace: 'default' }],
      plans: [fresh],
    })
    vi.mocked(watchCluster).mockRejectedValueOnce(new ClusterError('CLOUD_EXEC_REQUIRED', 'stale', false))

    fireEvent.click(screen.getByRole('button', { name: 'Start watch' }))
    const dialog = await screen.findByRole('dialog', { name: 'Confirm cloud credential plugin' })
    expect(within(dialog).getByText('C:\\approved\\fresh.exe')).toBeInTheDocument()
    expect(watchCluster).toHaveBeenCalledTimes(1)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm and read snapshot' }))
    await waitFor(() => expect(snapshotCluster).toHaveBeenCalledTimes(2))
    expect(vi.mocked(snapshotCluster).mock.calls[1]?.[0].cloudExecConfirmation).toEqual(fresh)
    expect(prepareCloudExec).toHaveBeenCalledTimes(2)
    expect(prepareCloudExec).toHaveBeenLastCalledWith('cloud-kubeconfig', stale.context)
  })

  it('does not commit a deferred watch-origin plan after Stop watch', async () => {
    const stale: CloudExecPlan = { provider: 'gke', context: '__proto__', server: 'https://gke.example', resolvedCommand: 'C:\\approved\\old.exe', args: ['--use_application_default_credentials'] }
    const fresh: CloudExecPlan = { ...stale, resolvedCommand: 'C:\\approved\\fresh.exe' }
    const refreshed = deferred<Awaited<ReturnType<typeof prepareCloudExec>>>()
    await renderConfirmedCloud(stale)
    vi.mocked(prepareCloudExec).mockReturnValueOnce(refreshed.promise)
    vi.mocked(watchCluster).mockRejectedValueOnce(new ClusterError('CLOUD_EXEC_REQUIRED', 'stale', false))

    fireEvent.click(screen.getByRole('button', { name: 'Start watch' }))
    await waitFor(() => expect(prepareCloudExec).toHaveBeenCalledTimes(2))
    fireEvent.click(screen.getByRole('button', { name: 'Stop watch' }))
    await screen.findByText('Watch stopped. Last observed state is retained.', { exact: true })
    await act(async () => {
      refreshed.resolve({ contexts: [{ name: stale.context, cluster: 'cluster', namespace: 'default' }], plans: [fresh] })
      await refreshed.promise
    })
    await flushPromises()

    expect(screen.queryByRole('dialog', { name: 'Confirm cloud credential plugin' })).not.toBeInTheDocument()
    expect(screen.queryByText('C:\\approved\\fresh.exe')).not.toBeInTheDocument()
    expect(screen.getByText('Watch stopped. Last observed state is retained.', { exact: true })).toBeInTheDocument()
    expect(snapshotCluster).toHaveBeenCalledTimes(1)
  })

  it('does not commit a deferred watch-origin plan after disconnect', async () => {
    const stale: CloudExecPlan = { provider: 'gke', context: 'constructor', server: 'https://eks.example', resolvedCommand: 'C:\\approved\\old.exe', args: ['--use_application_default_credentials'] }
    const fresh: CloudExecPlan = { ...stale, resolvedCommand: 'C:\\approved\\fresh.exe' }
    const refreshed = deferred<Awaited<ReturnType<typeof prepareCloudExec>>>()
    await renderConfirmedCloud(stale)
    vi.mocked(prepareCloudExec).mockReturnValueOnce(refreshed.promise)
    vi.mocked(watchCluster).mockRejectedValueOnce(new ClusterError('CLOUD_EXEC_REQUIRED', 'stale', false))

    fireEvent.click(screen.getByRole('button', { name: 'Start watch' }))
    await waitFor(() => expect(prepareCloudExec).toHaveBeenCalledTimes(2))
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }))
    await screen.findByText('Disconnected. Observed state and the in-memory kubeconfig were cleared.', { exact: true })
    await act(async () => {
      refreshed.resolve({ contexts: [{ name: stale.context, cluster: 'cluster', namespace: 'default' }], plans: [fresh] })
      await refreshed.promise
    })
    await flushPromises()

    expect(screen.queryByRole('dialog', { name: 'Confirm cloud credential plugin' })).not.toBeInTheDocument()
    expect(screen.queryByText('C:\\approved\\fresh.exe')).not.toBeInTheDocument()
    expect(screen.getByText('Disconnected. Observed state and the in-memory kubeconfig were cleared.', { exact: true })).toBeInTheDocument()
    expect(snapshotCluster).toHaveBeenCalledTimes(1)
  })
})
