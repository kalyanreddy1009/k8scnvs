// SPDX-License-Identifier: AGPL-3.0-only
import { AlertTriangle } from 'lucide-react'
import { selectDisplayedGraph, selectShowingLastValid, useWorkspaceStore } from '../store/workspace'

/** Explains why the graph is stale or empty, and offers the next step. */
export function WorkbenchBanner({ onShowProblems, onOpenHelm }: {
  onShowProblems: () => void
  onOpenHelm: () => void
}) {
  const showingLastValid = useWorkspaceStore(selectShowingLastValid)
  const nothingValid = useWorkspaceStore((state) =>
    state.currentAnalysis !== null && !state.currentAnalysis.valid && selectDisplayedGraph(state).nodes.length === 0)
  const looksLikeHelmTemplate = useWorkspaceStore((state) => /\{\{.*\}\}/.test(state.source))
  if (!showingLastValid && !nothingValid) return null

  return (
    <div className="stale-banner" role="alert">
      <AlertTriangle size={17} aria-hidden="true" />
      <div>
        <strong>{showingLastValid ? 'Showing last valid configuration' : 'No valid configuration yet'}</strong>
        <span>
          {looksLikeHelmTemplate
            ? 'This looks like a Helm template. Render its whole chart in Helm Explorer to see the result.'
            : showingLastValid
              ? 'The graph shows your last working version while you fix the current YAML.'
              : 'There are no valid Kubernetes documents here. Fix the current YAML to build a graph.'}
        </span>
      </div>
      {looksLikeHelmTemplate && (
        <button className="button secondary compact-button" type="button" onClick={onOpenHelm}>Open Helm Explorer</button>
      )}
      <button className="button secondary compact-button" type="button" onClick={onShowProblems}>Show problems</button>
    </div>
  )
}
