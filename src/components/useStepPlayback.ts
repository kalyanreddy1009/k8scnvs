// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useState } from 'react'

/** How long each step stays on screen while the steps play on their own. */
export const STEP_MS = 3200

export interface StepPlayback {
  active: number
  playing: boolean
  play: () => void
  pause: () => void
  next: () => void
  previous: () => void
  goTo: (index: number) => void
}

interface PlaybackState {
  key: string
  active: number
  playing: boolean
  // Bumped to look again later when the page was hidden as a step came due.
  tick: number
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * Plays a list of steps one after another. A new `key` starts again at the first step and plays on its own, unless
 * the user prefers reduced motion. Any manual move pauses playback.
 */
export function useStepPlayback(count: number, key: string): StepPlayback {
  const [state, setState] = useState<PlaybackState>(() => ({ key, active: 0, playing: !prefersReducedMotion(), tick: 0 }))
  let current = state
  if (state.key !== key) {
    current = { key, active: 0, playing: !prefersReducedMotion(), tick: 0 }
    setState(current)
  }
  const last = Math.max(count - 1, 0)
  const active = Math.min(current.active, last)
  const playing = current.playing && count > 0

  useEffect(() => {
    if (!playing) return undefined
    const timer = setTimeout(() => {
      setState((latest) => {
        // The page is hidden, so wait and look again rather than moving on unseen.
        if (document.hidden) return { ...latest, tick: latest.tick + 1 }
        if (latest.active >= last) return { ...latest, playing: false }
        // Arriving at the last step ends the run.
        return { ...latest, active: latest.active + 1, playing: latest.active + 1 < last }
      })
    }, STEP_MS)
    return () => clearTimeout(timer)
  }, [playing, active, current.tick, last, key])

  const play = useCallback(() => {
    setState((latest) => ({ ...latest, playing: true, active: latest.active >= last ? 0 : latest.active }))
  }, [last])
  const pause = useCallback(() => setState((latest) => ({ ...latest, playing: false })), [])
  const goTo = useCallback((index: number) => {
    setState((latest) => ({ ...latest, playing: false, active: Math.min(Math.max(index, 0), last) }))
  }, [last])
  const next = useCallback(() => goTo(active + 1), [goTo, active])
  const previous = useCallback(() => goTo(active - 1), [goTo, active])

  return { active, playing, play, pause, next, previous, goTo }
}
