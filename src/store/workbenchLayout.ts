// SPDX-License-Identifier: AGPL-3.0-only
import { create } from 'zustand'

export type EditorPlacement = 'below' | 'beside' | 'hidden'
type OpenPlacement = Exclude<EditorPlacement, 'hidden'>

export const MIN_GRAPH_SHARE = 25
export const MAX_GRAPH_SHARE = 80
/** The diagram is what people came for, so it gets the larger part of the page. */
export const DEFAULT_GRAPH_SHARE: Record<OpenPlacement, number> = { below: 62, beside: 58 }
const STORAGE_KEY = 'k8scnvs-workbench'

interface SavedLayout {
  editor: EditorPlacement
  graphShare: Record<OpenPlacement, number>
}

interface WorkbenchLayoutState extends SavedLayout {
  setEditor: (editor: EditorPlacement) => void
  setGraphShare: (placement: OpenPlacement, share: number) => void
  /** Opens the editor again if it was hidden. Returns whether it had to. */
  showEditor: () => boolean
}

export function clampGraphShare(share: number): number {
  return Math.min(MAX_GRAPH_SHARE, Math.max(MIN_GRAPH_SHARE, Math.round(share)))
}

export function parseSavedLayout(raw: string | null): SavedLayout {
  const fallback: SavedLayout = { editor: 'below', graphShare: { ...DEFAULT_GRAPH_SHARE } }
  if (!raw) return fallback
  try {
    const value = JSON.parse(raw) as Partial<SavedLayout> | null
    if (typeof value !== 'object' || value === null) return fallback
    const share = (placement: OpenPlacement) => {
      const saved: unknown = value.graphShare?.[placement]
      return typeof saved === 'number' && Number.isFinite(saved) ? clampGraphShare(saved) : DEFAULT_GRAPH_SHARE[placement]
    }
    return {
      editor: value.editor === 'beside' || value.editor === 'hidden' ? value.editor : 'below',
      graphShare: { below: share('below'), beside: share('beside') },
    }
  } catch {
    return fallback
  }
}

function read(): SavedLayout {
  try {
    return parseSavedLayout(window.localStorage.getItem(STORAGE_KEY))
  } catch {
    // Storage can be unavailable in hardened browser contexts; the default layout still works.
    return parseSavedLayout(null)
  }
}

function save({ editor, graphShare }: SavedLayout) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ editor, graphShare }))
  } catch {
    // See read(): the choice simply lasts until the page closes.
  }
}

export const useWorkbenchLayout = create<WorkbenchLayoutState>()((set, get) => ({
  ...read(),
  setEditor: (editor) => {
    set({ editor })
    save(get())
  },
  setGraphShare: (placement, share) => {
    set((state) => ({ graphShare: { ...state.graphShare, [placement]: clampGraphShare(share) } }))
    save(get())
  },
  showEditor: () => {
    if (get().editor !== 'hidden') return false
    get().setEditor('below')
    return true
  },
}))
