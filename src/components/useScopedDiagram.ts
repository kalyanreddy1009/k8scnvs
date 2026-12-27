// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useMemo } from 'react'
import type { ResourceGraph } from '../core'
import { selectDisplayedGraph, useWorkspaceStore } from '../store/workspace'
import type { LayoutPositions } from '../store/workspace'
import { graphOfPlace, layoutOfPlace, withPlaceLayout } from './diagramScope'

interface ScopedDiagram {
  graph: ResourceGraph
  savedLayout: LayoutPositions
  /** The saved positions as they are now, for code that runs later than the render. */
  readLayout: () => LayoutPositions
  saveLayout: (positions: LayoutPositions, options?: { automatic?: boolean }) => void
}

/** The resources and saved positions of one namespace, or of the whole project without a place. */
export function useScopedDiagram(place: string | undefined): ScopedDiagram {
  const projectGraph = useWorkspaceStore(selectDisplayedGraph)
  const projectLayout = useWorkspaceStore((state) => state.layout)
  const saveProjectLayout = useWorkspaceStore((state) => state.saveLayout)
  const graph = useMemo(
    () => place === undefined ? projectGraph : graphOfPlace(projectGraph, place),
    [projectGraph, place],
  )
  const savedLayout = useMemo(
    () => place === undefined ? projectLayout : layoutOfPlace(projectLayout, place),
    [projectLayout, place],
  )
  const readLayout = useCallback(() => {
    const { layout } = useWorkspaceStore.getState()
    return place === undefined ? layout : layoutOfPlace(layout, place)
  }, [place])
  const saveLayout = useCallback((positions: LayoutPositions, options?: { automatic?: boolean }) => {
    saveProjectLayout(
      place === undefined ? positions : withPlaceLayout(useWorkspaceStore.getState().layout, place, positions),
      options,
    )
  }, [saveProjectLayout, place])
  return { graph, savedLayout, readLayout, saveLayout }
}
