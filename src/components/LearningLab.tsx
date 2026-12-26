// SPDX-License-Identifier: AGPL-3.0-only
import { useMemo, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { ArrowRight, Check, GraduationCap, RotateCcw } from 'lucide-react'
import { analyzeManifest, isCurrentAnalysis } from '../core'
import { lessonCatalog } from '../learning/catalog'
import { LESSON_PARTS } from '../learning/types'
import type { LessonLevel, LessonPartId, LearningProgressRecord } from '../learning/types'
import { loadLearningProgress, resetLearningProgress, updateLessonProgress } from '../learning/progress'
import { useWorkspaceStore } from '../store/workspace'
import { ChangeSummaryNotice } from './ChangeSummaryNotice'
import { FilmPlate } from './FilmPlate'
import type { FilmStill } from './FilmPlate'
import { GraphCanvas } from './GraphCanvas'
import { Inspector } from './Inspector'
import { LessonProgress, OverallProgress } from './LessonProgress'
import { SourceEditor } from './SourceEditor'

function blankProgress(projectId: string): LearningProgressRecord {
  return { schemaVersion: 1, projectId, lessons: {} }
}

const lessonVariantName = (lessonId: string) => `lesson:${lessonId}`
const contextFileName = (lessonId: string, contextId: string) => `${lessonId}-${contextId}.yaml`

const levelStills: Readonly<Record<LessonLevel, FilmStill>> = {
  beginner: 'journey-000',
  intermediate: 'journey-070',
  advanced: 'learn-100',
}

/** What the workbench shows before there is anything to work on. */
function LessonScene({ still, title, text }: { still: FilmStill; title: string; text: string }) {
  // Only the stills that were asked for are downloaded, and the one on screen stays until the next has arrived.
  const [wanted, setWanted] = useState<readonly FilmStill[]>([still])
  const [arrived, setArrived] = useState<readonly FilmStill[]>([])
  const [front, setFront] = useState(still)
  if (!wanted.includes(still)) setWanted([...wanted, still])
  if (front !== still && arrived.includes(still)) setFront(still)
  const arrive = (name: FilmStill) => setArrived((current) => current.includes(name) ? current : [...current, name])

  return (
    <div className={`lesson-placeholder${arrived.length > 1 ? ' is-crossfading' : ''}`}>
      {wanted.map((name) => (
        <div key={name} data-still={name} onLoad={() => arrive(name)}
          className={`lesson-still${name === front && arrived.includes(name) ? ' is-shown' : ''}`}>
          <FilmPlate still={name} sizes="(max-width: 900px) 100vw, 50vw" />
        </div>
      ))}
      <div className="lesson-words">
        <h3>{title}</h3>
        <p>{text}</p>
      </div>
    </div>
  )
}

export function LearningLab({ theme, initialLessonId }: {
  theme: 'dark' | 'light'
  /** Opens this lesson instead of the one read last. */
  initialLessonId?: string
}) {
  const projectId = useWorkspaceStore((state) => state.projectId)
  const analysis = useWorkspaceStore((state) => state.currentAnalysis ?? state.lastValidAnalysis)
  const selectedNodeId = useWorkspaceStore((state) => state.selectedNodeId)
  const selectNode = useWorkspaceStore((state) => state.selectNode)
  const setViewMode = useWorkspaceStore((state) => state.setViewMode)
  const [initial] = useState(() => {
    try {
      const record = loadLearningProgress(projectId, lessonCatalog)
      return { record, error: null as string | null }
    } catch (error) {
      return { record: blankProgress(projectId), error: error instanceof Error ? error.message : 'Learning progress could not be loaded.' }
    }
  })
  const [lessonId, setLessonId] = useState(initialLessonId ?? initial.record.lastLessonId ?? 'deployments')
  const [activeLessonId, setActiveLessonId] = useState<string | null>(null)
  const [activePart, setActivePart] = useState<LessonPartId>('concept')
  const [progress, setProgress] = useState<LearningProgressRecord>(initial.record)
  const [notice, setNotice] = useState<string | null>(initial.error)
  const lesson = lessonCatalog.find((candidate) => candidate.id === lessonId) ?? lessonCatalog[0]!
  const lessonProgress = progress.lessons[lesson.id]
  const completedParts = lessonProgress?.completedParts ?? []
  // The Projects dialog can open another variant while this page stays, so what is really open decides.
  const started = useWorkspaceStore((state) => activeLessonId === lesson.id
    && state.variants.find((variant) => variant.id === state.activeVariantId)?.name === lessonVariantName(lesson.id))
  const loadedContext = useWorkspaceStore((state) => started
    ? lesson.contexts?.find((context) => state.fileName === contextFileName(lesson.id, context.id))
    : undefined)
  const contextAnalyses = useMemo(() => Object.fromEntries((lesson.contexts ?? []).map((context) => [
    context.id, analyzeManifest(context.source),
  ])), [lesson])

  function save(lessonToSave: string, update: Parameters<typeof updateLessonProgress>[0]['update']) {
    try {
      setProgress(updateLessonProgress({ projectId, lessonId: lessonToSave, lessons: lessonCatalog, update }))
      setNotice(null)
      return true
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Learning progress could not be saved.')
      return false
    }
  }

  function chooseLesson(id: string) {
    setLessonId(id)
    setActivePart('concept')
    const next = lessonCatalog.find((candidate) => candidate.id === id)!
    setProgress((current) => ({ ...current, lastLessonId: id }))
    save(id, { completedParts: progress.lessons[id]?.completedParts ?? [] })
    setViewMode(next.viewMode)
  }

  function startLesson() {
    const state = useWorkspaceStore.getState()
    const variantName = lessonVariantName(lesson.id)
    const existing = state.variants.find((variant) => variant.name === variantName)
    if (existing) {
      state.activateVariant(existing.id)
      // It compares your project with the lesson, which says nothing useful and briefly pushes the tabs down.
      useWorkspaceStore.setState({ changeSummary: null })
    } else {
      state.createVariant(variantName)
      useWorkspaceStore.getState().importSource(`${lesson.id}.yaml`, lesson.source)
    }
    setViewMode(lesson.viewMode)
    setActiveLessonId(lesson.id)
    setActivePart('concept')
    save(lesson.id, { completedParts: progress.lessons[lesson.id]?.completedParts ?? [] })
  }

  function chooseContext(id: string) {
    const context = lesson.contexts?.find((candidate) => candidate.id === id)
    if (!context) return
    // An import replaces the open files, so the lesson's own copy has to be open, not the project.
    if (!started) startLesson()
    useWorkspaceStore.getState().importSource(contextFileName(lesson.id, id), context.source)
    // The same context may be loaded already, and then nothing else would start the analysis.
    useWorkspaceStore.getState().analyzeNow()
  }

  function markComplete(part: LessonPartId) {
    const completed = new Set([...completedParts, part])
    save(lesson.id, { completedParts: [...completed], ...(part === 'check' ? { answerCorrect: lessonProgress?.answerCorrect } : {}) })
  }

  function answer(optionId: string) {
    const correct = optionId === lesson.check.answerId
    const completed = new Set([...completedParts, 'check' as const])
    save(lesson.id, { answerId: optionId, answerCorrect: correct, completedParts: [...completed] })
  }

  function validateChallenge() {
    if (!isCurrentAnalysis(analysis)) {
      setNotice('The lesson YAML is invalid or stale. Repair it before validating this challenge.')
      return
    }
    if (lesson.challenge.success({ analysis, contextAnalyses })) {
      const completed = new Set([...completedParts, 'challenge' as const])
      if (save(lesson.id, { challengeCompleted: true, completedParts: [...completed] })) {
        setNotice('Challenge complete. The real graph satisfies every lesson predicate.')
      }
    } else {
      setNotice('The graph does not satisfy the challenge yet. Review the source diff and relationships, then try again.')
    }
  }

  function resetProgress(lessonToReset?: string) {
    const hasProgress = Object.values(progress.lessons).some((entry) => entry.completedParts.length > 0)
    if (!lessonToReset && hasProgress && !window.confirm('Reset progress in every lesson? This cannot be undone.')) return
    try {
      resetLearningProgress(projectId, lessonToReset, lessonCatalog)
      setProgress(loadLearningProgress(projectId, lessonCatalog))
      setNotice(lessonToReset ? 'Lesson progress reset.' : 'All learning progress reset.')
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Learning progress could not be reset.')
    }
  }

  function tabKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const index = LESSON_PARTS.findIndex((part) => part.id === activePart)
    let next: number | undefined
    if (event.key === 'ArrowRight') next = (index + 1) % LESSON_PARTS.length
    if (event.key === 'ArrowLeft') next = (index - 1 + LESSON_PARTS.length) % LESSON_PARTS.length
    if (event.key === 'Home') next = 0
    if (event.key === 'End') next = LESSON_PARTS.length - 1
    if (next === undefined) return
    event.preventDefault()
    const part = LESSON_PARTS[next]!
    setActivePart(part.id)
    document.getElementById(`lesson-tab-${part.id}`)?.focus()
  }

  const partIndex = LESSON_PARTS.findIndex((part) => part.id === activePart)
  const nextPart = LESSON_PARTS[partIndex + 1]
  const nextLesson = nextPart ? undefined : lessonCatalog[lessonCatalog.indexOf(lesson) + 1]

  function goNext() {
    // A question and a challenge are only complete once they are answered, so moving on does not mark them.
    // Only the lesson on screen can be marked. A lesson that is not open yet has no part to complete.
    if (started && activePart !== 'check' && activePart !== 'challenge' && !completedParts.includes(activePart)) markComplete(activePart)
    if (nextPart) {
      setActivePart(nextPart.id)
      document.getElementById(`lesson-tab-${nextPart.id}`)?.focus()
    } else if (nextLesson) {
      chooseLesson(nextLesson.id)
      document.getElementById('lesson-tab-concept')?.focus()
    }
  }

  const showEditor = started && ['example', 'experiment', 'challenge'].includes(activePart)
  const showDiagram = started && activePart === 'diagram'

  return (
    <main className="learning-lab" aria-label="Learning Lab">
      <header className="lab-heading">
        <div>
          <h1><GraduationCap size={24} aria-hidden="true" /> Learning Lab</h1>
          <p className="lab-subtitle">Lessons with live diagrams.</p>
        </div>
        <button className="button secondary compact-button" type="button" onClick={() => resetProgress()}>
          <RotateCcw size={14} aria-hidden="true" /> Reset all progress
        </button>
      </header>
      <div className="learning-layout">
        <aside className="curriculum" aria-label="Curriculum" tabIndex={0}>
          <OverallProgress lessons={lessonCatalog} progress={progress} />
          {(['beginner', 'intermediate', 'advanced'] as const).map((level) => (
            <section key={level}>
              <h2>{level}</h2>
              {lessonCatalog.filter((candidate) => candidate.level === level).map((candidate) => {
                const complete = progress.lessons[candidate.id]?.completedParts.length ?? 0
                return (
                  <button
                    key={candidate.id}
                    type="button"
                    className={candidate.id === lesson.id ? 'selected' : ''}
                    aria-pressed={candidate.id === lesson.id}
                    onClick={() => chooseLesson(candidate.id)}
                  >
                    <span>{candidate.title}</span>
                    <LessonProgress completed={complete} />
                  </button>
                )
              })}
            </section>
          ))}
        </aside>

        <section className="lesson-workspace" aria-labelledby="lesson-title" tabIndex={0}>
          <div className="lesson-heading">
            <div>
              <span className="lesson-level">{lesson.level} · {completedParts.length}/8 parts complete</span>
              <h2 id="lesson-title">{lesson.title}</h2>
              <p>{lesson.summary}</p>
            </div>
            <div className="lesson-actions">
              <button className="button secondary compact-button" type="button" onClick={() => resetProgress(lesson.id)}>Reset lesson</button>
              <button className={`button compact-button ${started ? 'secondary' : 'primary'}`} type="button" onClick={startLesson}>
                {started ? 'Reload lesson' : completedParts.length > 0 ? 'Resume lesson' : 'Start lesson'}
              </button>
            </div>
          </div>
          <progress max={8} value={completedParts.length} aria-label={`${completedParts.length} of 8 lesson parts complete`} />
          {lesson.contexts && (
            <label className="context-picker">Simulated cluster context
              <select value={loadedContext?.id ?? lesson.contexts[0]!.id} onChange={(event) => chooseContext(event.target.value)}>
                {lesson.contexts.map((context) => <option key={context.id} value={context.id}>{context.label}</option>)}
              </select>
            </label>
          )}
          <div className="lesson-tabs" role="tablist" aria-label="Lesson parts">
            {LESSON_PARTS.map((part) => (
              <button
                id={`lesson-tab-${part.id}`}
                key={part.id}
                type="button"
                role="tab"
                aria-selected={activePart === part.id}
                aria-controls={`lesson-panel-${activePart}`}
                tabIndex={activePart === part.id ? 0 : -1}
                onClick={() => setActivePart(part.id)}
                onKeyDown={tabKeyDown}
              >
                {completedParts.includes(part.id) && <Check size={12} aria-hidden="true" />}
                {part.label}
              </button>
            ))}
          </div>

          <div id={`lesson-panel-${activePart}`} className="lesson-panel" role="tabpanel" aria-labelledby={`lesson-tab-${activePart}`} tabIndex={0}>
            {activePart === 'concept' && lesson.concept.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
            {activePart === 'example' && <p>Edit the real example below, or use it as the lesson baseline. It runs in a dedicated lesson variant.</p>}
            {activePart === 'diagram' && <p>This is the live analysis of the current lesson YAML. Select resources and relationships to inspect their evidence.</p>}
            {activePart === 'resources' && (
              <div className="lesson-resources">
                {analysis?.graph.nodes.map((node) => (
                  <button key={node.id} type="button" className={selectedNodeId === node.id ? 'selected' : ''} onClick={() => selectNode(node.id)}>
                    <strong>{node.kind} · {node.name}</strong>
                    <span>{node.provenance} · {node.namespace || node.scope}</span>
                    <small>{lesson.resourceNotes[node.kind] ?? 'Inspect this resource and its actual fields in the Inspector.'}</small>
                  </button>
                ))}
              </div>
            )}
            {activePart === 'flow' && (
              <ol className="lesson-flow">
                {lesson.flow.map((step, index) => <li key={step}><span>Step {index + 1}</span>{step}</li>)}
              </ol>
            )}
            {activePart === 'experiment' && (
              <div className="lesson-instruction">
                <h3>Interactive experiment</h3>
                <p>{lesson.experiment.instruction}</p>
                <p>Use the real Monaco editor below. The What changed summary comes from the new graph diff.</p>
                <code>Find: {lesson.experiment.find}</code>
                <code>Replace: {lesson.experiment.replacement}</code>
              </div>
            )}
            {activePart === 'check' && (
              <fieldset className="knowledge-check">
                <legend>{lesson.check.question}</legend>
                {lesson.check.options.map((option) => (
                  <label key={option.id}>
                    <input type="radio" name={`check-${lesson.id}`} checked={lessonProgress?.answerId === option.id} onChange={() => answer(option.id)} />
                    {option.text}
                  </label>
                ))}
                {lessonProgress?.answerId && (
                  <p role="status">{lessonProgress.answerCorrect ? 'Correct. ' : 'Not quite. '}{lesson.check.explanation}</p>
                )}
              </fieldset>
            )}
            {activePart === 'challenge' && (
              <div className="lesson-instruction">
                <h3>Practical challenge</h3>
                <p>{lesson.challenge.instruction}</p>
                {lesson.challenge.requires ? (
                  <p className="boundary-note">Requires {lesson.challenge.requires}</p>
                ) : (
                  <button className="button primary" type="button" onClick={validateChallenge} disabled={!isCurrentAnalysis(analysis)}>Validate against the real graph</button>
                )}
                {lessonProgress?.challengeCompleted && <p role="status">Challenge completed and saved.</p>}
              </div>
            )}
          </div>
          <div className="lesson-footer">
            <button className="button secondary" type="button" onClick={() => markComplete(activePart)} disabled={completedParts.includes(activePart)}>
              {completedParts.includes(activePart) ? 'Part complete' : 'Mark part complete'}
            </button>
            {(nextPart || nextLesson) && (
              <button className="button primary lesson-next" type="button" onClick={goNext}>
                {nextPart ? `Next: ${nextPart.label}` : `Next lesson: ${nextLesson!.title}`}
                <ArrowRight size={14} aria-hidden="true" />
              </button>
            )}
            <span>Progress is saved only in this browser.</span>
          </div>
        </section>

        <section className="lesson-live" aria-label="Lesson live workbench" tabIndex={0}>
          {showDiagram ? <GraphCanvas theme={theme} /> : null}
          {showEditor ? <SourceEditor theme={theme} /> : null}
          {!showDiagram && !showEditor && started && activePart === 'resources' ? <Inspector /> : null}
          {!showDiagram && !showEditor && !(started && activePart === 'resources') && (
            <LessonScene
              still={levelStills[lesson.level]}
              title={started ? 'Lesson ready' : 'Start the lesson to try it yourself'}
              text={started ? 'Choose Example YAML, Live diagram, Experiment, or Practical challenge to open the live workbench.' : 'The lesson opens its own example YAML and live diagram. Your project stays as you left it.'}
            />
          )}
          <ChangeSummaryNotice />
        </section>
      </div>
      {notice && <div className="lab-notice" role="status">{notice}</div>}
    </main>
  )
}
