// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import type { DriftEntry } from '../observed/drift'
import type { TelemetryQueryResult } from '../telemetry/types'
import { completeAI, getAIStatus } from './client'
import { buildAIContext, serializeAIContext } from './context'
import type { AICompletion, AIStatus } from './types'

const UNVERIFIED_WARNING = 'UNVERIFIED AI OUTPUT — not observed evidence, drift proof, traffic proof, or export verification'

interface AIAssistantPanelProps {
  entries: readonly DriftEntry[]
  telemetryResult?: TelemetryQueryResult | null
  resetKey?: string | number
}

function errorMessage(reason: unknown, fallback: string): string {
  return reason instanceof Error && reason.message ? reason.message : fallback
}

export function AIAssistantPanel({ entries, telemetryResult = null, resetKey = 0 }: AIAssistantPanelProps) {
  const [status, setStatus] = useState<AIStatus | null>(null)
  const [statusError, setStatusError] = useState<string | null>(null)
  const [selectedIds, setSelectedIds] = useState<readonly string[]>([])
  const [question, setQuestion] = useState('')
  const [consentGiven, setConsentGiven] = useState(false)
  const [completion, setCompletion] = useState<AICompletion | null>(null)
  const [requestError, setRequestError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const statusAbortRef = useRef<AbortController | null>(null)
  const statusGenerationRef = useRef(0)
  const requestAbortRef = useRef<AbortController | null>(null)
  const requestGenerationRef = useRef(0)

  const configured = status?.configured ? status : null
  const selectedEntries = useMemo(
    () => entries.filter((entry) => selectedIds.includes(entry.id)),
    [entries, selectedIds],
  )
  const preparedContext = useMemo(() => {
    try {
      const context = buildAIContext(selectedEntries, telemetryResult ?? undefined)
      return { context, serialized: serializeAIContext(context), error: null }
    } catch {
      return { context: null, serialized: null, error: 'Selected context could not be prepared safely. No AI request was sent.' }
    }
  }, [selectedEntries, telemetryResult])
  const questionByteLength = new TextEncoder().encode(question).byteLength
  const questionValid = question.trim().length > 0 && questionByteLength <= 2048
  const canSend = configured !== null && consentGiven && questionValid && preparedContext.context !== null && !busy
  const requestInputs = useMemo(() => ({
    entries,
    telemetryResult,
    serializedContext: preparedContext.serialized,
    status,
  }), [entries, telemetryResult, preparedContext.serialized, status])
  const [previousRequestInputs, setPreviousRequestInputs] = useState(requestInputs)
  const [previousResetKey, setPreviousResetKey] = useState(resetKey)

  const clearRequestPresentation = useCallback(() => {
    setBusy(false)
    setConsentGiven(false)
    setCompletion(null)
    setRequestError(null)
  }, [])

  const invalidateRequest = useCallback(() => {
    requestGenerationRef.current += 1
    requestAbortRef.current?.abort()
    requestAbortRef.current = null
    clearRequestPresentation()
  }, [clearRequestPresentation])

  useEffect(() => {
    const controller = new AbortController()
    const generation = ++statusGenerationRef.current
    statusAbortRef.current = controller
    void getAIStatus(controller.signal).then((nextStatus) => {
      if (statusGenerationRef.current !== generation || controller.signal.aborted) return
      setStatus(nextStatus)
    }).catch((reason: unknown) => {
      if (statusGenerationRef.current !== generation || controller.signal.aborted) return
      setStatusError(errorMessage(reason, 'AI status could not be loaded safely.'))
    }).finally(() => {
      if (statusGenerationRef.current === generation && statusAbortRef.current === controller) {
        statusAbortRef.current = null
      }
    })
    return () => {
      statusGenerationRef.current += 1
      statusAbortRef.current?.abort()
      statusAbortRef.current = null
    }
  }, [])

  useEffect(() => () => {
    requestGenerationRef.current += 1
    requestAbortRef.current?.abort()
    requestAbortRef.current = null
  }, [])

  useLayoutEffect(() => {
    requestGenerationRef.current += 1
    requestAbortRef.current?.abort()
    requestAbortRef.current = null
  }, [requestInputs, resetKey])

  if (previousRequestInputs !== requestInputs) {
    setPreviousRequestInputs(requestInputs)
    clearRequestPresentation()
  }
  if (previousResetKey !== resetKey) {
    setPreviousResetKey(resetKey)
    clearRequestPresentation()
    setSelectedIds([])
    setQuestion('')
  }

  function toggleEntry(id: string, checked: boolean) {
    invalidateRequest()
    setSelectedIds((current) => {
      if (!checked) return current.filter((selectedId) => selectedId !== id)
      if (current.includes(id) || selectedEntries.length >= 8) return current
      return [...current, id]
    })
  }

  async function sendRequest() {
    if (!configured || !consentGiven || !questionValid || !preparedContext.context || busy) return
    const generation = ++requestGenerationRef.current
    requestAbortRef.current?.abort()
    const controller = new AbortController()
    requestAbortRef.current = controller
    setBusy(true)
    setCompletion(null)
    setRequestError(null)
    try {
      const answer = await completeAI({
        question,
        consent: true,
        context: preparedContext.context,
      }, controller.signal)
      if (requestGenerationRef.current !== generation || controller.signal.aborted) return
      setCompletion(answer)
      setConsentGiven(false)
    } catch (reason) {
      if (requestGenerationRef.current !== generation || controller.signal.aborted) return
      setRequestError(errorMessage(reason, 'The AI request could not be completed safely.'))
      setConsentGiven(false)
    } finally {
      if (requestGenerationRef.current === generation) {
        setBusy(false)
        if (requestAbortRef.current === controller) requestAbortRef.current = null
      }
    }
  }

  return (
    <section className="ai-assistant-panel" aria-labelledby="ai-assistant-heading">
      <div className="ai-assistant-heading">
        <div>
          <h2 id="ai-assistant-heading">Grounded AI assistant</h2>
          <p>Only explicitly selected drift entries and the current telemetry result are eligible. AI output cannot verify either source.</p>
        </div>
        <span className="ai-verification">NOT VERIFIED</span>
      </div>

      {!status && !statusError && <p className="ai-assistant-status" role="status">Checking AI configuration…</p>}
      {statusError && <p className="ai-assistant-error" role="alert">AI unavailable: {statusError}</p>}
      {status && !status.configured && <p className="ai-assistant-status" role="status">AI unavailable: no AI provider is configured.</p>}
      {configured && (
        <dl className="ai-provider-details" aria-label="AI provider configuration">
          <div><dt>Provider</dt><dd>{configured.provider}</dd></div>
          <div><dt>Model</dt><dd>{configured.model}</dd></div>
          <div><dt>Destination</dt><dd>{configured.destination}</dd></div>
          <div><dt>Processing</dt><dd>{configured.processing === 'local' ? 'Local processing' : 'Remote processing'}</dd></div>
          <div><dt>Verification</dt><dd>NOT VERIFIED</dd></div>
        </dl>
      )}

      <fieldset className="ai-resource-selection">
        <legend>Drift entries for AI context ({selectedEntries.length}/8 selected)</legend>
        <p>No entries are selected by default. Select no more than eight; unsafe context is rejected before any request.</p>
        {entries.length > 0 ? (
          <div className="ai-resource-list" tabIndex={0} aria-label="Drift entries available for AI context">
            {entries.map((entry) => {
              const checked = selectedIds.includes(entry.id) && selectedEntries.some((selected) => selected.id === entry.id)
              const limitReached = selectedEntries.length >= 8 && !checked
              return (
                <label key={entry.id} className="ai-resource-option">
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={!configured || limitReached}
                    aria-label={`Include ${entry.id} in AI context`}
                    onChange={(event) => toggleEntry(entry.id, event.target.checked)}
                  />
                  <span>{entry.id}</span>
                  <span className={`drift-badge ${entry.status}`}>{entry.status}</span>
                </label>
              )
            })}
          </div>
        ) : <p role="status">No drift entries are available. Only the current telemetry result, if present, will be included.</p>}
      </fieldset>

      <form className="ai-assistant-form" onSubmit={(event) => {
        event.preventDefault()
        void sendRequest()
      }}>
        <label className="ai-question-label">Question for AI
          <textarea
            rows={3}
            value={question}
            aria-describedby="ai-question-byte-count"
            disabled={!configured}
            onChange={(event) => {
              invalidateRequest()
              setQuestion(event.target.value)
            }}
            placeholder="Ask about only the previewed evidence"
          />
        </label>
        <span id="ai-question-byte-count" className="ai-question-count" aria-label="Question byte count">{questionByteLength}/2048 UTF-8 bytes</span>

        {preparedContext.error ? (
          <p className="ai-assistant-error" role="alert">{preparedContext.error}</p>
        ) : (
          <div className="ai-context-preview">
            <label id="ai-context-preview-label">Exact serialized AI context</label>
            <pre
              aria-label="Exact serialized AI context"
              aria-labelledby="ai-context-preview-label"
              tabIndex={0}
            >{preparedContext.serialized}</pre>
          </div>
        )}

        <label className="ai-consent">
          <input
            type="checkbox"
            checked={consentGiven}
            disabled={!configured || !preparedContext.context}
            onChange={(event) => setConsentGiven(event.target.checked)}
          />
          <span>{configured
            ? `I consent to send this exact context and question to ${configured.provider} at ${configured.destination} for ${configured.processing === 'local' ? 'local' : 'remote'} processing.`
            : 'I consent to send this exact context only after an AI provider is configured.'}</span>
        </label>
        <button className="button primary" type="submit" disabled={!canSend}>{busy ? 'Sending…' : 'Send to AI'}</button>
      </form>

      {busy && <p className="ai-assistant-status" role="status">Waiting for the configured AI provider. Observed state and telemetry remain unchanged.</p>}
      {requestError && <p className="ai-assistant-error" role="alert">AI request error: {requestError}</p>}
      {completion && (
        <section className="ai-answer" aria-label="Unverified AI answer">
          <p className="ai-answer-warning" role="alert"><AlertTriangle size={18} aria-hidden="true" />{UNVERIFIED_WARNING}</p>
          <dl className="ai-provider-details" aria-label="Actual AI response provider">
            <div><dt>Provider</dt><dd>{completion.provider}</dd></div>
            <div><dt>Model</dt><dd>{completion.model}</dd></div>
            <div><dt>Processing</dt><dd>{completion.processing === 'local' ? 'Local processing' : 'Remote processing'}</dd></div>
          </dl>
          <div className="ai-answer-text">{completion.answer}</div>
        </section>
      )}
    </section>
  )
}
