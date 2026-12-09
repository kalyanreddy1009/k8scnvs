// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useRef, useState } from 'react'
import { listTelemetryProviders, queryTelemetry } from './client'
import type { TelemetryProvider, TelemetryProviderId, TelemetryQueryResult } from './types'
import { telemetryMetricLabel } from './traffic'
import type { TelemetryTrafficProjection } from './traffic'

type ProviderState = 'loading' | 'ready' | 'empty' | 'error'

interface TelemetryPanelProps {
  result: TelemetryQueryResult | null
  traffic: TelemetryTrafficProjection
  onResultChange: (result: TelemetryQueryResult | null) => void
}

function errorMessage(reason: unknown, fallback: string): string {
  return reason instanceof Error && reason.message ? reason.message : fallback
}

export function TelemetryPanel({ result, traffic, onResultChange }: TelemetryPanelProps) {
  const [providers, setProviders] = useState<TelemetryProvider[]>([])
  const [providerState, setProviderState] = useState<ProviderState>('loading')
  const [providerError, setProviderError] = useState<string | null>(null)
  const [provider, setProvider] = useState<TelemetryProviderId | ''>('')
  const [query, setQuery] = useState('')
  const [rangeSeconds, setRangeSeconds] = useState(0)
  const [stepSeconds, setStepSeconds] = useState(0)
  const [queryBusy, setQueryBusy] = useState(false)
  const [queryError, setQueryError] = useState<string | null>(null)
  const providerAbortRef = useRef<AbortController | null>(null)
  const providerGenerationRef = useRef(0)
  const queryAbortRef = useRef<AbortController | null>(null)
  const queryGenerationRef = useRef(0)
  const selectedProvider = providers.find((candidate) => candidate.id === provider)

  useEffect(() => {
    const controller = new AbortController()
    const generation = ++providerGenerationRef.current
    providerAbortRef.current = controller
    void listTelemetryProviders(controller.signal).then((available) => {
      if (providerGenerationRef.current !== generation || controller.signal.aborted) return
      setProviders(available)
      setProviderState(available.length > 0 ? 'ready' : 'empty')
      setProvider((current) => available.some((candidate) => candidate.id === current)
        ? current
        : available[0]?.id ?? '')
    }).catch((reason: unknown) => {
      if (providerGenerationRef.current !== generation || controller.signal.aborted) return
      setProviderState('error')
      setProviderError(errorMessage(reason, 'Configured telemetry providers could not be loaded.'))
    }).finally(() => {
      if (providerGenerationRef.current === generation && providerAbortRef.current === controller) {
        providerAbortRef.current = null
      }
    })
    return () => {
      providerGenerationRef.current += 1
      providerAbortRef.current?.abort()
      providerAbortRef.current = null
    }
  }, [])

  useEffect(() => () => {
    queryGenerationRef.current += 1
    queryAbortRef.current?.abort()
    queryAbortRef.current = null
  }, [])

  const invalidateQuery = useCallback(() => {
    queryGenerationRef.current += 1
    queryAbortRef.current?.abort()
    queryAbortRef.current = null
    setQueryBusy(false)
    setQueryError(null)
    onResultChange(null)
  }, [onResultChange])

  async function runQuery() {
    if (!selectedProvider || !query.trim()) return
    if (rangeSeconds !== 0 && (!Number.isInteger(stepSeconds) || stepSeconds < 5 || stepSeconds > 300)) {
      invalidateQuery()
      setQueryError('Step must be a whole number from 5 to 300 seconds; 15 seconds is valid.')
      return
    }

    invalidateQuery()
    const generation = queryGenerationRef.current
    const controller = new AbortController()
    queryAbortRef.current = controller
    setQueryBusy(true)
    try {
      const nextResult = await queryTelemetry({
        provider: selectedProvider.id,
        query,
        rangeSeconds,
        stepSeconds: rangeSeconds === 0 ? 0 : stepSeconds,
      }, controller.signal)
      if (queryGenerationRef.current !== generation || controller.signal.aborted) return
      onResultChange(nextResult)
    } catch (reason) {
      if (queryGenerationRef.current !== generation || controller.signal.aborted) return
      setQueryError(errorMessage(reason, 'The telemetry query could not be completed.'))
    } finally {
      if (queryGenerationRef.current === generation) {
        setQueryBusy(false)
        if (queryAbortRef.current === controller) queryAbortRef.current = null
      }
    }
  }

  return (
    <section className="telemetry-panel" aria-labelledby="telemetry-heading">
      <div className="telemetry-heading-line">
        <div>
          <h2 id="telemetry-heading">Measured telemetry</h2>
          <p>Provider-returned series are separate from observed API relationships. No units or rates are inferred.</p>
        </div>
        <span className={`telemetry-state ${providerState}`}>
          {providerState === 'loading' ? 'Loading providers…' : providerState === 'ready' ? 'Providers configured' : 'Telemetry unavailable'}
        </span>
      </div>

      <form className="telemetry-controls" onSubmit={(event) => {
        event.preventDefault()
        void runQuery()
      }}>
        <label>Telemetry provider
          <select value={provider} disabled={providerState === 'loading' || providers.length === 0} onChange={(event) => {
            invalidateQuery()
            setProvider(event.target.value as TelemetryProviderId | '')
          }}>
            {providers.length === 0 && <option value="">No configured providers</option>}
            {providers.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.id}</option>)}
          </select>
        </label>
        <label>Recording window
          <select value={rangeSeconds} onChange={(event) => {
            const nextRange = Number(event.target.value)
            invalidateQuery()
            setRangeSeconds(nextRange)
            setStepSeconds(nextRange === 0 ? 0 : 15)
          }}>
            <option value={0}>Instant</option>
            <option value={60}>60s</option>
            <option value={300}>300s</option>
          </select>
        </label>
        <label>Step (seconds)
          <input type="number" min={5} max={300} step={1} value={stepSeconds} disabled={rangeSeconds === 0} onChange={(event) => {
            invalidateQuery()
            setStepSeconds(Number(event.target.value))
          }} />
        </label>
        <label className="telemetry-query-input">PromQL query
          <textarea rows={2} maxLength={512} value={query} onChange={(event) => {
            invalidateQuery()
            setQuery(event.target.value)
          }} placeholder="Enter an explicit provider query" />
        </label>
        <button className="button primary" type="submit" disabled={!selectedProvider || !query.trim()}>
          {queryBusy ? 'Run again' : 'Run telemetry query'}
        </button>
      </form>

      {selectedProvider && <p className="telemetry-destination">Startup-approved destination: <code>{selectedProvider.destination}</code></p>}
      {providerState === 'loading' && <p className="telemetry-status" role="status">Loading configured telemetry providers; queries are not available yet.</p>}
      {providerState === 'empty' && <p className="telemetry-status" role="status">No telemetry providers are configured. Observed traffic is unavailable.</p>}
      {providerState === 'error' && <p className="telemetry-error" role="alert">Telemetry providers unavailable: {providerError}</p>}
      {queryBusy && <p className="telemetry-status" role="status">Querying {selectedProvider?.id ?? provider}… Waiting for an actual result.</p>}
      {queryError && <p className="telemetry-error" role="alert">Telemetry query error: {queryError}</p>}
      {!result && !queryBusy && !queryError && providerState === 'ready' && <p className="telemetry-status" role="status">No telemetry result. Run an explicit query; observed traffic is unavailable until actual series are returned.</p>}

      {result && (
        <div className="telemetry-result">
          <p className={`telemetry-status ${result.status}`} role="status">
            {result.status === 'partial'
              ? 'Partial telemetry result: only returned series are shown; observed traffic may be incomplete.'
              : 'Complete telemetry result from the configured provider.'}
          </p>
          <dl className="telemetry-provenance">
            <div><dt>Provider</dt><dd>{result.provider}</dd></div>
            <div><dt>Queried at</dt><dd>{result.provenance.queriedAt}</dd></div>
            <div><dt>Start</dt><dd>{result.provenance.start}</dd></div>
            <div><dt>End</dt><dd>{result.provenance.end}</dd></div>
            <div><dt>Step</dt><dd>{result.provenance.stepSeconds}s</dd></div>
          </dl>
          {result.warnings.length > 0 && <ul className="telemetry-warnings" aria-label="Telemetry warnings">
            {result.warnings.map((warning, index) => <li key={`${warning.code}-${index}`}><strong>{warning.code}</strong>: {warning.message}</li>)}
          </ul>}

          {result.series.length === 0 ? (
            <p className="telemetry-status" role="status">No series returned; observed traffic unavailable. This is not a claim of healthy zero traffic.</p>
          ) : (
            <>
              <div className="cluster-table-scroll telemetry-table-scroll" tabIndex={0} aria-label="Telemetry series table">
                <table>
                  <caption>Up to 32 actual series. Values and timestamps are reproduced as returned; no units are inferred.</caption>
                  <thead><tr><th>Metric</th><th>Allowlisted labels</th><th>Actual points</th></tr></thead>
                  <tbody>{result.series.slice(0, 32).map((seriesValue, seriesIndex) => (
                    <tr key={seriesIndex}>
                      <td>{telemetryMetricLabel(seriesValue.metric)}</td>
                      <td>{Object.entries(seriesValue.labels).length > 0
                        ? Object.entries(seriesValue.labels).map(([key, value]) => <span className="telemetry-label" key={key}>{key}={value}</span>)
                        : 'None'}</td>
                      <td>{seriesValue.values.length > 0 ? <ol className="telemetry-points">
                        {seriesValue.values.map((point, pointIndex) => <li key={`${point.timestamp}-${pointIndex}`}>
                          <time dateTime={point.timestamp}>{point.timestamp}</time> <span>{point.value}</span>
                        </li>)}
                      </ol> : 'No actual points'}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
              <div className="telemetry-traffic" aria-label="Observed traffic projection">
                {traffic.edges.length > 0 && <p role="status">{traffic.edges.length} measured traffic {traffic.edges.length === 1 ? 'overlay' : 'overlays'} from actual matched series. Values are not combined.</p>}
                {traffic.edges.length === 0 && <p role="status">Observed traffic unavailable for the returned series. No overlay was created.</p>}
                {traffic.unresolved.length > 0 && <ul className="telemetry-unresolved" aria-label="Unresolved telemetry traffic">
                  {traffic.unresolved.map((item) => <li key={item.seriesIndex}>{item.reason}</li>)}
                </ul>}
              </div>
            </>
          )}
        </div>
      )}
    </section>
  )
}
