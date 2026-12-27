// SPDX-License-Identifier: AGPL-3.0-only
import { useId, useState } from 'react'
import { Pause, Play, SkipBack, SkipForward } from 'lucide-react'
import type { SimulationStep } from '../core'
import type { StepPlayback } from './useStepPlayback'

/** The steps as a playable sequence: one step is open at a time and the active one lights up in the diagram. */
export function SimulationSteps({ steps, playback }: { steps: SimulationStep[]; playback: StepPlayback }) {
  const { active, playing, play, pause, next, previous, goTo } = playback
  // Starting the run clears the last announcement; the status text stays silent while steps play.
  const idBase = useId()
  // The reader is told a step only when they moved to it, not for every step of an autoplay run.
  const [announce, setAnnounce] = useState(false)
  const last = steps.length - 1
  const moveBy = (move: () => void) => {
    move()
    setAnnounce(true)
  }
  const playAll = () => {
    setAnnounce(false)
    play()
  }

  return (
    <div className="simulation-steps-panel" role="region" tabIndex={0} aria-label="Simulation steps">
      <div className="simulation-step-controls">
        <button type="button" className="step-control" aria-label="Previous step" onClick={() => moveBy(previous)} disabled={active <= 0}>
          <SkipBack size={18} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="step-control primary"
          aria-label={playing ? 'Pause steps' : 'Play steps'}
          onClick={() => (playing ? pause() : playAll())}
        >
          {playing ? <Pause size={18} aria-hidden="true" /> : <Play size={18} aria-hidden="true" />}
        </button>
        <button type="button" className="step-control" aria-label="Next step" onClick={() => moveBy(next)} disabled={active >= last}>
          <SkipForward size={18} aria-hidden="true" />
        </button>
        <span className="step-position">{active + 1} of {steps.length}</span>
      </div>
      <div className="step-progress" aria-hidden="true">
        <span style={{ transform: `scaleX(${(active + 1) / steps.length})` }} />
      </div>
      <p className="visually-hidden" role="status">{announce && !playing ? steps[active]?.title : ''}</p>
      <ol className="simulation-steps">
        {steps.map((step, index) => {
          const isActive = index === active
          const bodyId = `${idBase}-step-${index}`
          return (
            <li key={step.id} className={isActive ? `${step.status} active` : step.status} aria-current={isActive ? 'step' : undefined}>
              <span className="step-status">Step {index + 1} · {step.status}</span>
              <h3>
                <button
                  type="button"
                  className="step-title"
                  aria-expanded={isActive}
                  aria-controls={bodyId}
                  onClick={() => moveBy(() => goTo(index))}
                >
                  {step.title}
                </button>
              </h3>
              <div id={bodyId} className="step-body" hidden={!isActive}>
                <p>{step.explanation}</p>
                <ul>{step.evidence.map((evidence) => <li key={evidence}>{evidence}</li>)}</ul>
              </div>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
