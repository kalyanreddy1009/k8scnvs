// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import type { Diagnostic } from '../core'
import { useWorkspaceStore } from '../store/workspace'
import { FilmPlate } from './FilmPlate'

const isError = (diagnostic: Diagnostic) => diagnostic.severity === 'error'
type Workspace = ReturnType<typeof useWorkspaceStore.getState>

/** The same three lists the Diagnostics bar counts. A boolean, so typing does not redraw the scenery. */
function hasError({ currentAnalysis, schemaDiagnostics }: Workspace): boolean {
  return [currentAnalysis?.diagnostics, currentAnalysis?.graph.diagnostics, schemaDiagnostics]
    .some((list) => list?.some(isError))
}

/** Faint weather behind the diagram. The Diagnostics bar says the same in words, so this is only scenery. */
export function CanvasAtmosphere() {
  const fault = useWorkspaceStore(hasError)
  // The red still is not fetched until there is an error, and then stays to fade out again.
  const [hasFaulted, setHasFaulted] = useState(fault)
  if (fault && !hasFaulted) setHasFaulted(true)

  return (
    <div className="canvas-atmosphere" data-weather={fault ? 'fault' : 'calm'} aria-hidden="true">
      <FilmPlate still="plate-000" className="weather-calm" />
      {hasFaulted && <FilmPlate still="plate-050" className="weather-fault" />}
    </div>
  )
}
