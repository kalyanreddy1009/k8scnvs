// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { MouseEvent } from 'react'
import { X } from 'lucide-react'
import '../styles/guide.css'
import { selectDisplayedGraph, useWorkspaceStore } from '../store/workspace'
import { focusYamlEditor } from './focusYamlEditor'
import { GUIDE_RESET_EVENT, GUIDE_STEPS, loadProgress, markDone, nextStep, pickShowcaseNode, saveProgress } from './guideSteps'
import type { GuideProgress, GuideStepId } from './guideSteps'

const TOUR_END = 'That is the whole tour. Your project saves itself in this browser.'

interface StudioGuideProps {
  onOpenSimulation: () => void
  onImport: (trigger: HTMLElement) => void
  simulationSeen: boolean
}

/** One slim line that suggests the next thing to try, and notices when it has been done. */
export function StudioGuide({ onOpenSimulation, onImport, simulationSeen }: StudioGuideProps) {
  const titleId = useId()
  const [initial] = useState(loadProgress)
  const [progress, setProgress] = useState<GuideProgress>(initial)
  // Whether the tour was already finished when this Studio opened; then the guide stays out of the way.
  const [finishedOnOpen, setFinishedOnOpen] = useState(() => nextStep(initial) === null)
  const projectId = useWorkspaceStore((state) => state.projectId)
  const variantId = useWorkspaceStore((state) => state.activeVariantId)
  const fileIds = useWorkspaceStore((state) => state.files.map((file) => file.id).join(','))
  const fileId = useWorkspaceStore((state) => state.activeFileId)
  const fileName = useWorkspaceStore((state) => state.fileName)
  const source = useWorkspaceStore((state) => state.source)
  const selectedNodeId = useWorkspaceStore((state) => state.selectedNodeId)
  // What the Studio looked like at the previous run of the edit check. Only a same-file change counts as an edit.
  const previous = useRef({ projectId, variantId, fileId, fileName, source })
  const openedSelection = useRef(selectedNodeId)
  const filesBefore = useRef({ projectId, variantId, fileIds })

  const record = useCallback((id: GuideStepId) => setProgress((current) => markDone(current, id)), [])

  // The Simulation Lab is opened outside this component, so its step is read here rather than recorded by an effect.
  const shown = useMemo(() => (simulationSeen ? markDone(progress, 'simulate') : progress), [progress, simulationSeen])

  useEffect(() => {
    saveProgress(shown)
  }, [shown])

  useEffect(() => {
    const reset = () => {
      setFinishedOnOpen(false)
      setProgress(loadProgress())
    }
    window.addEventListener(GUIDE_RESET_EVENT, reset)
    return () => window.removeEventListener(GUIDE_RESET_EVENT, reset)
  }, [])

  useEffect(() => {
    const before = previous.current
    previous.current = { projectId, variantId, fileId, fileName, source }
    const sameFile = before.projectId === projectId && before.variantId === variantId
      && before.fileId === fileId && before.fileName === fileName
    if (sameFile && before.source !== source) record('edit')
  }, [projectId, variantId, fileId, fileName, source, record])

  useEffect(() => {
    if (selectedNodeId !== null && selectedNodeId !== openedSelection.current) record('path')
    openedSelection.current = selectedNodeId
  }, [selectedNodeId, record])

  useEffect(() => {
    const before = filesBefore.current
    filesBefore.current = { projectId, variantId, fileIds }
    if (before.projectId !== projectId || before.variantId !== variantId) return
    const previousIds = before.fileIds.split(',').filter(Boolean)
    const currentIds = fileIds.split(',').filter(Boolean)
    // An import replaces every file with new ones. Adding, renaming or removing a file keeps some of the old ids.
    const kept = previousIds.some((id) => currentIds.includes(id))
    if (previousIds.length > 0 && currentIds.length > 0 && !kept) record('import')
  }, [projectId, variantId, fileIds, record])

  // The guide's own buttons disappear with it, so focus goes to the Studio first, not to the page body.
  const hide = () => {
    document.querySelector<HTMLElement>('main.workbench')?.focus()
    setProgress((current) => (current.hidden ? current : { ...current, hidden: true }))
  }
  const next = nextStep(shown)

  function runAction(event: MouseEvent<HTMLButtonElement>) {
    if (next === null) {
      hide()
      return
    }
    if (next.id === 'edit') focusYamlEditor()
    if (next.id === 'path') {
      const node = pickShowcaseNode(selectDisplayedGraph(useWorkspaceStore.getState()).nodes)
      if (node) useWorkspaceStore.getState().selectNode(node.id)
    }
    if (next.id === 'simulate') onOpenSimulation()
    if (next.id === 'import') onImport(event.currentTarget)
  }

  if (shown.hidden) return null
  if (next === null && finishedOnOpen) return null
  const position = next ? GUIDE_STEPS.indexOf(next) + 1 : GUIDE_STEPS.length

  return (
    <section className="studio-guide" aria-labelledby={titleId}>
      <h2 id={titleId} className="visually-hidden">Guide</h2>
      <p className="studio-guide-message" role="status">
        {next && <span className="studio-guide-label">Next</span>}
        <span key={next?.id ?? 'end'} className="studio-guide-text">{next ? next.text : TOUR_END}</span>
      </p>
      <button className="button secondary compact-button studio-guide-action" type="button" onClick={runAction}>
        {next ? next.action : 'Done'}
      </button>
      {next && <span className="studio-guide-count">{`${position} of ${GUIDE_STEPS.length}`}</span>}
      <button className="icon-button studio-guide-hide" type="button" onClick={hide} aria-label="Hide guide" title="Hide guide">
        <X size={15} aria-hidden="true" />
      </button>
    </section>
  )
}
