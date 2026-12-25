// SPDX-License-Identifier: AGPL-3.0-only
import { useRef } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { DEFAULT_GRAPH_SHARE, MAX_GRAPH_SHARE, MIN_GRAPH_SHARE, useWorkbenchLayout } from '../store/workbenchLayout'
import { placements } from './editorPlacements'

const KEYBOARD_STEP = 4

/** Chooses where the YAML editor sits. */
export function EditorPlacementSwitch() {
  const editor = useWorkbenchLayout((state) => state.editor)
  const setEditor = useWorkbenchLayout((state) => state.setEditor)
  return (
    <div className="segmented placement-switch" role="group" aria-label="Editor position">
      {placements.map(({ id, label, icon: Icon }) => (
        <button key={id} type="button" aria-label={label} title={label} aria-pressed={editor === id} onClick={() => setEditor(id)}>
          <Icon size={15} aria-hidden="true" />
        </button>
      ))}
    </div>
  )
}

/** The bar between the diagram and the editor. Drag it, use the arrow keys, or double-click to reset. */
export function SplitHandle() {
  const placement = useWorkbenchLayout((state) => state.editor)
  const graphShare = useWorkbenchLayout((state) => state.graphShare)
  const setGraphShare = useWorkbenchLayout((state) => state.setGraphShare)
  const grabOffset = useRef(0)
  if (placement === 'hidden') return null
  const beside = placement === 'beside'
  const share = graphShare[placement]

  function start(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return
    event.preventDefault()
    const bar = event.currentTarget.getBoundingClientRect()
    grabOffset.current = beside ? event.clientX - bar.left : event.clientY - bar.top
    event.currentTarget.setPointerCapture(event.pointerId)
    event.currentTarget.focus()
  }

  function drag(event: PointerEvent<HTMLDivElement>) {
    if (!event.currentTarget.hasPointerCapture(event.pointerId) || placement === 'hidden') return
    const area = event.currentTarget.parentElement!.getBoundingClientRect()
    const position = (beside ? event.clientX - area.left : event.clientY - area.top) - grabOffset.current
    const size = beside ? area.width : area.height
    if (size > 0) setGraphShare(placement, (position / size) * 100)
  }

  function resizeWithKeys(event: KeyboardEvent<HTMLDivElement>) {
    if (placement === 'hidden') return
    const smaller = beside ? 'ArrowLeft' : 'ArrowUp'
    const larger = beside ? 'ArrowRight' : 'ArrowDown'
    const next = event.key === smaller ? share - KEYBOARD_STEP
      : event.key === larger ? share + KEYBOARD_STEP
        : event.key === 'Home' ? MIN_GRAPH_SHARE
          : event.key === 'End' ? MAX_GRAPH_SHARE : undefined
    if (next === undefined) return
    event.preventDefault()
    setGraphShare(placement, next)
  }

  return (
    <div
      className="split-handle"
      role="separator"
      tabIndex={0}
      aria-label="Resize the diagram and editor"
      aria-orientation={beside ? 'vertical' : 'horizontal'}
      aria-valuenow={share}
      aria-valuemin={MIN_GRAPH_SHARE}
      aria-valuemax={MAX_GRAPH_SHARE}
      title="Drag to resize. Double-click to reset."
      onPointerDown={start}
      onPointerMove={drag}
      onDoubleClick={() => setGraphShare(placement, DEFAULT_GRAPH_SHARE[placement])}
      onKeyDown={resizeWithKeys}
    />
  )
}
