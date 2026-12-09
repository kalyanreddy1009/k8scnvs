// SPDX-License-Identifier: AGPL-3.0-only
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { analyzeManifestSet } from '../core'
import type { ResourceNode } from '../core'
import {
  checkClusterHealth,
  disconnectCluster,
  listClusterContexts,
  snapshotCluster,
  watchCluster,
} from '../cluster/client'
import type { ClusterSnapshot } from '../cluster/types'
import { ClusterExplorer } from '../components/ClusterExplorer'
import type { DriftEntry } from '../observed/drift'
import { useWorkspaceStore } from '../store/workspace'
import type { TelemetryQueryResult } from '../telemetry/types'
import { AIAssistantPanel } from './AIAssistantPanel'
import { completeAI, getAIStatus } from './client'
import { buildAIContext, serializeAIContext } from './context'
import type { AICompletion, AIConfiguredStatus, AIStatus } from './types'

vi.mock('./client', () => ({
  getAIStatus: vi.fn(),
  completeAI: vi.fn(),
}))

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

const configured: AIConfiguredStatus = {
  configured: true,
  provider: 'openai',
  model: 'configured-model',
  destination: 'https://api.openai.example',
  processing: 'remote',
  verification: 'not-verified',
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((resolvePromise) => { resolve = resolvePromise })
  return { promise, resolve }
}

function node(replicas: number, observed = false, name = 'shop'): ResourceNode {
  return {
    id: 'node-id',
    kind: 'Deployment',
    name,
    namespace: 'default',
    scope: 'namespaced',
    category: 'workload',
    provenance: observed ? 'observed' : 'declared',
    labels: { app: 'shop' },
    containers: [],
    raw: {
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      metadata: { name, namespace: 'default', labels: { app: 'shop' } },
      spec: { replicas },
    },
    synthetic: false,
    ...(observed ? {
      observed: {
        uid: 'observed-uid',
        resourceVersion: '17',
        generation: 3,
        observedAt: '2026-12-06T12:00:00Z',
        context: 'envtest',
      },
    } : {}),
  }
}

function entry(id = 'apps/Deployment/default/shop'): DriftEntry {
  const name = id.split('/').pop() ?? 'shop'
  return {
    id,
    status: 'modified',
    desired: node(2, false, name),
    observed: node(3, true, name),
    changedPaths: ['spec.replicas'],
    unknownPaths: [],
  }
}

function telemetry(): TelemetryQueryResult {
  return {
    jobId: 'telemetry-job',
    status: 'complete',
    provider: 'prometheus',
    resultType: 'matrix',
    series: [{
      metric: 'http_requests_total',
      labels: { source: 'frontend', destination: 'api', code: '200' },
      values: [{ timestamp: '2026-12-06T12:00:00Z', value: '1.25' }],
    }],
    warnings: [],
    provenance: {
      queriedAt: '2026-12-06T12:00:00Z',
      start: '2026-12-06T11:59:00Z',
      end: '2026-12-06T12:00:00Z',
      stepSeconds: 15,
    },
  }
}

function completion(answer: string, overrides: Partial<AICompletion> = {}): AICompletion {
  return {
    jobId: 'completion-job',
    status: 'complete',
    provider: 'openai',
    model: 'actual-response-model',
    processing: 'remote',
    answer,
    verification: 'not-verified',
    ...overrides,
  }
}

interface PanelProps {
  entries?: readonly DriftEntry[]
  telemetryResult?: TelemetryQueryResult | null
  resetKey?: string | number
}

function panel({ entries = [entry()], telemetryResult = telemetry(), resetKey = 'snapshot-1' }: PanelProps = {}) {
  return <AIAssistantPanel entries={entries} telemetryResult={telemetryResult} resetKey={resetKey} />
}

async function renderConfigured(props: PanelProps = {}) {
  const view = render(panel(props))
  expect(await screen.findByText('NOT VERIFIED', { exact: true })).toBeVisible()
  return view
}

function prepareRequest(question = 'What changed?') {
  fireEvent.click(screen.getByRole('checkbox', { name: 'Include apps/Deployment/default/shop in AI context' }))
  fireEvent.change(screen.getByLabelText('Question for AI'), { target: { value: question } })
}

function consent() {
  fireEvent.click(screen.getByRole('checkbox', { name: /I consent to send this exact context/ }))
}

function clusterSnapshot(jobId = 'snapshot-job'): ClusterSnapshot {
  return {
    jobId,
    status: 'complete',
    resources: [],
    warnings: [],
    provenance: {
      context: 'envtest',
      serverVersion: 'v1.37.0',
      observedAt: '2026-12-06T12:00:00Z',
      collectionStartedAt: '2026-12-06T11:59:58Z',
      collectionCompletedAt: '2026-12-06T11:59:59Z',
      resourceVersions: {},
    },
  }
}

async function loadExplorerSnapshot() {
  render(<ClusterExplorer theme="dark" />)
  fireEvent.change(screen.getByLabelText('Choose kubeconfig file'), {
    target: { files: [new File(['test-kubeconfig'], 'kubeconfig.yaml')] },
  })
  fireEvent.click(await screen.findByRole('button', { name: 'Read cluster snapshot' }))
  expect(await screen.findByText(configured.destination, { exact: true })).toBeVisible()
  await waitFor(() => expect(snapshotCluster).toHaveBeenCalledTimes(1))
}

let previousWorkspaceState: ReturnType<typeof useWorkspaceStore.getState>

beforeEach(() => {
  previousWorkspaceState = useWorkspaceStore.getState()
  vi.mocked(getAIStatus).mockResolvedValue(configured)
  vi.mocked(completeAI).mockImplementation(async (input) => completion('AI answer', { jobId: input.jobId ?? 'generated-job' }))
  vi.mocked(checkClusterHealth).mockResolvedValue(undefined)
  vi.mocked(disconnectCluster).mockResolvedValue(undefined)
  vi.mocked(listClusterContexts).mockResolvedValue([
    { name: 'envtest', cluster: 'envtest', namespace: 'default' },
    { name: 'other', cluster: 'other', namespace: 'default' },
  ])
  vi.mocked(snapshotCluster).mockImplementation(async () => clusterSnapshot())
  vi.mocked(watchCluster).mockImplementation(() => new Promise<void>(() => {}))
})

afterEach(() => {
  cleanup()
  useWorkspaceStore.setState(previousWorkspaceState, true)
  vi.clearAllMocks()
})

describe('AIAssistantPanel', () => {
  it('reports an unconfigured helper without requesting a completion or accepting credentials', async () => {
    vi.mocked(getAIStatus).mockResolvedValueOnce({ configured: false, verification: 'unavailable' })
    render(panel())

    expect(await screen.findByText('AI unavailable: no AI provider is configured.', { exact: true })).toBeVisible()
    expect(getAIStatus).toHaveBeenCalledWith(expect.any(AbortSignal))
    expect(completeAI).not.toHaveBeenCalled()
    expect(screen.queryByLabelText(/secret|kubeconfig|token|api[ -]?key|password/i)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Send to AI' })).toBeDisabled()
  })

  it('defaults to no selected resources and previews the exact serialized selected context', async () => {
    const entries = [entry(), entry('apps/Deployment/default/other')]
    const telemetryResult = telemetry()
    await renderConfigured({ entries, telemetryResult })
    const preview = screen.getByLabelText('Exact serialized AI context')
    expect(screen.getAllByRole('checkbox', { name: /Include .* in AI context/ })).toHaveLength(2)
    expect(screen.getAllByRole('checkbox', { name: /Include .* in AI context/ }).every((input) => !(input as HTMLInputElement).checked)).toBe(true)
    expect(preview.textContent).toBe(serializeAIContext(buildAIContext([], telemetryResult)))

    fireEvent.click(screen.getByRole('checkbox', { name: 'Include apps/Deployment/default/shop in AI context' }))
    expect(preview.textContent).toBe(serializeAIContext(buildAIContext([entries[0]!], telemetryResult)))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Include apps/Deployment/default/other in AI context' }))
    expect(preview.textContent).toBe(serializeAIContext(buildAIContext(entries, telemetryResult)))
  })

  it('limits explicit selection to eight drift entries', async () => {
    const entries = Array.from({ length: 9 }, (_, index) => entry(`apps/Deployment/default/shop-${index}`))
    await renderConfigured({ entries, telemetryResult: null })
    for (const item of entries.slice(0, 8)) {
      fireEvent.click(screen.getByRole('checkbox', { name: `Include ${item.id} in AI context` }))
    }
    expect(screen.getAllByRole('checkbox', { name: /Include .* in AI context/ }).filter((input) => (input as HTMLInputElement).checked)).toHaveLength(8)
    expect(screen.getByRole('checkbox', { name: 'Include apps/Deployment/default/shop-8 in AI context' })).toBeDisabled()
  })

  it('requires fresh consent and resets it on question, resource, telemetry, and context changes', async () => {
    const firstTelemetry = telemetry()
    const view = await renderConfigured({ telemetryResult: firstTelemetry })
    prepareRequest()
    const consentInput = screen.getByRole('checkbox', { name: /I consent to send this exact context/ })
    const send = screen.getByRole('button', { name: 'Send to AI' })
    expect(send).toBeDisabled()
    fireEvent.click(send)
    expect(completeAI).not.toHaveBeenCalled()

    consent()
    expect(send).toBeEnabled()
    fireEvent.change(screen.getByLabelText('Question for AI'), { target: { value: 'A revised question?' } })
    expect(consentInput).not.toBeChecked()

    consent()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Include apps/Deployment/default/shop in AI context' }))
    expect(consentInput).not.toBeChecked()

    consent()
    view.rerender(panel({ telemetryResult: { ...firstTelemetry } }))
    expect(consentInput).not.toBeChecked()

    consent()
    view.rerender(panel({ entries: [{ ...entry() }], telemetryResult: firstTelemetry }))
    expect(consentInput).not.toBeChecked()
  })

  it('sends the exact question and previewed context, then requires consent again', async () => {
    const entries = [entry()]
    const telemetryResult = telemetry()
    await renderConfigured({ entries, telemetryResult })
    prepareRequest('  Preserve this exact question?  ')
    consent()
    fireEvent.click(screen.getByRole('button', { name: 'Send to AI' }))

    await waitFor(() => expect(completeAI).toHaveBeenCalledTimes(1))
    expect(completeAI).toHaveBeenCalledWith({
      question: '  Preserve this exact question?  ',
      consent: true,
      context: buildAIContext(entries, telemetryResult),
    }, expect.any(AbortSignal))
    expect(await screen.findByText('AI answer', { exact: true })).toBeVisible()
    expect(screen.getByRole('checkbox', { name: /I consent to send this exact context/ })).not.toBeChecked()
    expect(screen.getByRole('button', { name: 'Send to AI' })).toBeDisabled()
  })

  it.each([
    { label: '2048 ASCII bytes', question: 'a'.repeat(2048), bytes: 2048, valid: true },
    { label: '2049 ASCII bytes', question: 'a'.repeat(2049), bytes: 2049, valid: false },
    { label: '512 four-byte characters', question: '😀'.repeat(512), bytes: 2048, valid: true },
    { label: '513 four-byte characters', question: '😀'.repeat(513), bytes: 2052, valid: false },
  ])('enforces the UTF-8 byte limit with consent and send gating: $label', async ({ question, bytes, valid }) => {
    await renderConfigured({ telemetryResult: null })
    prepareRequest(question)
    expect(screen.getByLabelText('Question byte count')).toHaveTextContent(`${bytes}/2048 UTF-8 bytes`)
    expect(screen.getByLabelText('Question for AI')).toHaveAccessibleDescription(`${bytes}/2048 UTF-8 bytes`)
    consent()
    const send = screen.getByRole('button', { name: 'Send to AI' })
    if (valid) {
      expect(send).toBeEnabled()
    } else {
      expect(send).toBeDisabled()
    }
    fireEvent.click(send)

    if (valid) {
      await waitFor(() => expect(completeAI).toHaveBeenCalledTimes(1))
      expect(completeAI).toHaveBeenCalledWith({
        question,
        consent: true,
        context: buildAIContext([entry()]),
      }, expect.any(AbortSignal))
      expect(await screen.findByText('AI answer', { exact: true })).toBeVisible()
      expect(screen.getByRole('checkbox', { name: /I consent to send this exact context/ })).not.toBeChecked()
    } else {
      expect(completeAI).not.toHaveBeenCalled()
    }
  })

  it('rejects unsafe selected context without sending it', async () => {
    const unsafe = entry()
    unsafe.observed!.raw = {
      apiVersion: 'v1',
      kind: 'Secret',
      metadata: { name: 'shop', namespace: 'default' },
      data: { password: 'not-for-ai' },
    }
    unsafe.observed!.kind = 'Secret'
    await renderConfigured({ entries: [unsafe], telemetryResult: null })
    prepareRequest()
    consent()

    expect(screen.getByRole('alert')).toHaveTextContent('Selected context could not be prepared safely. No AI request was sent.')
    expect(screen.queryByLabelText('Exact serialized AI context')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Send to AI' })).toBeDisabled()
    expect(completeAI).not.toHaveBeenCalled()
  })

  it('aborts superseded and unmounted requests and never lets an older answer replace a newer one', async () => {
    const first = deferred<AICompletion>()
    const second = deferred<AICompletion>()
    const third = deferred<AICompletion>()
    vi.mocked(completeAI)
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
      .mockReturnValueOnce(third.promise)
    const view = await renderConfigured()

    prepareRequest('first question')
    consent()
    fireEvent.click(screen.getByRole('button', { name: 'Send to AI' }))
    await waitFor(() => expect(completeAI).toHaveBeenCalledTimes(1))
    const firstSignal = vi.mocked(completeAI).mock.calls[0]?.[1]

    fireEvent.change(screen.getByLabelText('Question for AI'), { target: { value: 'second question' } })
    expect(firstSignal?.aborted).toBe(true)
    consent()
    fireEvent.click(screen.getByRole('button', { name: 'Send to AI' }))
    await waitFor(() => expect(completeAI).toHaveBeenCalledTimes(2))

    await act(async () => {
      second.resolve(completion('newer answer'))
      await second.promise
    })
    expect(await screen.findByText('newer answer', { exact: true })).toBeVisible()
    await act(async () => {
      first.resolve(completion('older answer'))
      await first.promise
    })
    expect(screen.queryByText('older answer', { exact: true })).not.toBeInTheDocument()
    expect(screen.getByText('newer answer', { exact: true })).toBeVisible()

    fireEvent.change(screen.getByLabelText('Question for AI'), { target: { value: 'third question' } })
    consent()
    fireEvent.click(screen.getByRole('button', { name: 'Send to AI' }))
    await waitFor(() => expect(completeAI).toHaveBeenCalledTimes(3))
    const thirdSignal = vi.mocked(completeAI).mock.calls[2]?.[1]
    view.unmount()
    expect(thirdSignal?.aborted).toBe(true)
    await act(async () => {
      third.resolve(completion('unmounted answer'))
      await third.promise
    })
  })

  it('aborts an in-flight status request on unmount', async () => {
    const pendingStatus = deferred<AIStatus>()
    vi.mocked(getAIStatus).mockReturnValueOnce(pendingStatus.promise)
    const view = render(panel())
    await waitFor(() => expect(getAIStatus).toHaveBeenCalledTimes(1))
    const signal = vi.mocked(getAIStatus).mock.calls[0]?.[0]
    view.unmount()
    expect(signal?.aborted).toBe(true)
    await act(async () => {
      pendingStatus.resolve(configured)
      await pendingStatus.promise
    })
  })

  it('clears selection, consent, question, and answer on the observed lifecycle reset', async () => {
    const entries = [entry()]
    const telemetryResult = telemetry()
    const originalEntries = structuredClone(entries)
    const originalTelemetry = structuredClone(telemetryResult)
    const view = await renderConfigured({ entries, telemetryResult, resetKey: 'context-a/snapshot-a' })
    prepareRequest()
    consent()
    fireEvent.click(screen.getByRole('button', { name: 'Send to AI' }))
    expect(await screen.findByText('AI answer', { exact: true })).toBeVisible()
    consent()

    view.rerender(panel({ entries, telemetryResult, resetKey: 'context-b/snapshot-b' }))
    expect(screen.getByRole('checkbox', { name: 'Include apps/Deployment/default/shop in AI context' })).not.toBeChecked()
    expect(screen.getByRole('checkbox', { name: /I consent to send this exact context/ })).not.toBeChecked()
    expect(screen.getByLabelText('Question for AI')).toHaveValue('')
    expect(screen.queryByText('AI answer', { exact: true })).not.toBeInTheDocument()
    expect(entries).toEqual(originalEntries)
    expect(telemetryResult).toEqual(originalTelemetry)
  })

  it('clears real ClusterExplorer AI state on snapshot replacement and during disconnect', async () => {
    const analysis = analyzeManifestSet([{
      fileName: 'app.yaml',
      source: 'apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: shop\n  namespace: default\nspec:\n  replicas: 2\n  selector:\n    matchLabels:\n      app: shop\n  template:\n    metadata:\n      labels:\n        app: shop\n    spec:\n      containers:\n        - name: app\n          image: nginx:1.27.3\n',
    }])
    useWorkspaceStore.setState({ currentAnalysis: analysis })
    await loadExplorerSnapshot()
    prepareRequest()
    consent()
    fireEvent.click(screen.getByRole('button', { name: 'Send to AI' }))
    expect(await screen.findByText('AI answer', { exact: true })).toBeVisible()
    consent()

    fireEvent.click(screen.getByRole('button', { name: 'Refresh snapshot' }))
    await waitFor(() => expect(snapshotCluster).toHaveBeenCalledTimes(2))
    expect(screen.getByRole('checkbox', { name: 'Include apps/Deployment/default/shop in AI context' })).not.toBeChecked()
    expect(screen.getByRole('checkbox', { name: /I consent to send this exact context/ })).not.toBeChecked()
    expect(screen.getByLabelText('Question for AI')).toHaveValue('')
    expect(screen.queryByText('AI answer', { exact: true })).not.toBeInTheDocument()

    prepareRequest('disconnect question')
    consent()
    fireEvent.click(screen.getByRole('button', { name: 'Send to AI' }))
    expect(await screen.findByText('AI answer', { exact: true })).toBeVisible()
    consent()
    const pendingDisconnect = deferred<void>()
    vi.mocked(disconnectCluster).mockReturnValueOnce(pendingDisconnect.promise)
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }))
    expect(screen.getByRole('checkbox', { name: 'Include apps/Deployment/default/shop in AI context' })).not.toBeChecked()
    expect(screen.getByRole('checkbox', { name: /I consent to send this exact context/ })).not.toBeChecked()
    expect(screen.getByLabelText('Question for AI')).toHaveValue('')
    expect(screen.queryByText('AI answer', { exact: true })).not.toBeInTheDocument()

    await act(async () => {
      pendingDisconnect.resolve(undefined)
      await pendingDisconnect.promise
    })
    expect(await screen.findByText('No observed snapshot', { exact: true })).toBeVisible()
  })

  it('presents unverified output without actions and cannot mutate observed resources, source, or telemetry', async () => {
    const entries = [entry()]
    const telemetryResult = telemetry()
    const originalEntries = structuredClone(entries)
    const originalTelemetry = structuredClone(telemetryResult)
    vi.mocked(completeAI).mockResolvedValueOnce(completion('Delete the Deployment and call the telemetry verified.', {
      provider: 'ollama',
      model: 'actual-local-model',
      processing: 'local',
    }))
    await renderConfigured({ entries, telemetryResult })
    prepareRequest()
    consent()
    fireEvent.click(screen.getByRole('button', { name: 'Send to AI' }))

    expect(await screen.findByText('Delete the Deployment and call the telemetry verified.', { exact: true })).toBeVisible()
    expect(screen.getByText('UNVERIFIED AI OUTPUT — not observed evidence, drift proof, traffic proof, or export verification', { exact: true })).toBeVisible()
    expect(screen.getByText('actual-local-model', { exact: true })).toBeVisible()
    expect(screen.getByText('ollama', { exact: true })).toBeVisible()
    expect(screen.queryByRole('button', { name: /apply|delete|export|verify|mutate/i })).not.toBeInTheDocument()
    expect(screen.getAllByRole('button')).toHaveLength(1)
    expect(entries).toEqual(originalEntries)
    expect(telemetryResult).toEqual(originalTelemetry)
    expect(telemetryResult.series[0]?.values[0]?.value).toBe('1.25')
  })
})
