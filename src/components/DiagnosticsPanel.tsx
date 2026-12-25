// SPDX-License-Identifier: AGPL-3.0-only
import { useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import {
  AlertCircle,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Info,
} from 'lucide-react'
import type { Diagnostic } from '../core'
import { focusYamlEditor } from './focusYamlEditor'
import {
  selectDisplayedGraph,
  useWorkspaceStore,
} from '../store/workspace'

function DiagnosticIcon({ severity }: { severity: Diagnostic['severity'] }) {
  if (severity === 'error') return <AlertCircle size={15} aria-hidden="true" />
  if (severity === 'warning') return <AlertTriangle size={15} aria-hidden="true" />
  return <Info size={15} aria-hidden="true" />
}

/**
 * The status bar. `openRequest` goes up by one each time something else on the page asks to show the list.
 * Children sit in the middle of the bar.
 */
export function DiagnosticsPanel({ openRequest = 0, children }: { openRequest?: number; children?: ReactNode }) {
  const [expanded, setExpanded] = useState(false)
  const [handledRequest, setHandledRequest] = useState(openRequest)
  if (openRequest !== handledRequest) {
    setHandledRequest(openRequest)
    setExpanded(true)
  }
  const analysis = useWorkspaceStore((state) => state.currentAnalysis)
  const schemaDiagnostics = useWorkspaceStore((state) => state.schemaDiagnostics)
  const graph = useWorkspaceStore(selectDisplayedGraph)
  const revealLocation = useWorkspaceStore((state) => state.revealLocation)
  const diagnostics = useMemo(() => {
    const unique = new Map<string, Diagnostic>()
    for (const diagnostic of [
      ...(analysis?.diagnostics ?? []),
      ...(analysis?.graph.diagnostics ?? []),
      ...schemaDiagnostics,
    ]) {
      const key = `${diagnostic.id}:${diagnostic.message}:${diagnostic.line ?? ''}`
      unique.set(key, diagnostic)
    }
    return [...unique.values()]
  }, [analysis, schemaDiagnostics])
  const errors = diagnostics.filter((diagnostic) => diagnostic.severity === 'error').length
  const warnings = diagnostics.filter(
    (diagnostic) => diagnostic.severity === 'warning',
  ).length
  const declared = graph.nodes.filter((node) => node.provenance === 'declared').length
  const expected = graph.nodes.filter((node) => node.provenance === 'expected').length

  return (
    <section
      className={`diagnostics-panel${expanded ? ' expanded' : ''}`}
      aria-label="Diagnostics"
    >
      <div className="diagnostics-summary">
        <button
          className="diagnostics-toggle"
          type="button"
          onClick={() => setExpanded((value) => !value)}
          aria-expanded={expanded}
          aria-controls="diagnostics-list"
        >
          {expanded ? (
            <ChevronDown size={16} aria-hidden="true" />
          ) : (
            <ChevronUp size={16} aria-hidden="true" />
          )}
          <strong>Diagnostics</strong>
          <span className={errors > 0 ? 'error-copy' : ''}>
            {errors} {errors === 1 ? 'error' : 'errors'}
          </span>
          <span className={warnings > 0 ? 'warning-copy' : ''}>
            {warnings} {warnings === 1 ? 'warning' : 'warnings'}
          </span>
        </button>
        {children}
        <div className="resource-counts" aria-live="polite">
          <span>{declared} declared</span>
          <span>{expected} expected</span>
          <span>{graph.edges.length} relationships</span>
        </div>
      </div>
      {expanded && (
        <div className="diagnostics-list" id="diagnostics-list">
          {diagnostics.length === 0 ? (
            <div className="diagnostics-clear">
              <Info size={15} aria-hidden="true" />
              No source or graph diagnostics for the current manifest.
            </div>
          ) : (
            diagnostics.map((diagnostic) => (
              <div
                className={`diagnostic-row ${diagnostic.severity}`}
                key={`${diagnostic.id}-${diagnostic.line ?? ''}`}
              >
                <DiagnosticIcon severity={diagnostic.severity} />
                <span className="diagnostic-severity">{diagnostic.severity}</span>
                <span className="diagnostic-message">{diagnostic.message}</span>
                {diagnostic.line !== undefined ? (
                  <button
                    className="source-location-button"
                    type="button"
                    onClick={() => {
                      revealLocation(
                        diagnostic.line!,
                        diagnostic.column,
                        diagnostic.resourceId,
                        diagnostic.file,
                      )
                      focusYamlEditor()
                    }}
                  >
                    {`${diagnostic.file ?? 'manifest'}:${diagnostic.line}`}
                  </button>
                ) : (
                  <span className="diagnostic-location">No source location</span>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </section>
  )
}
