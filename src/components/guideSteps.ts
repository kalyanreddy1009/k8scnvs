// SPDX-License-Identifier: AGPL-3.0-only
import type { ResourceNode } from '../core'

export type GuideStepId = 'edit' | 'path' | 'simulate' | 'import'

export interface GuideStep {
  id: GuideStepId
  text: string
  action: string
}

export interface GuideProgress {
  done: GuideStepId[]
  hidden: boolean
}

export const GUIDE_STORAGE_KEY = 'k8scnvs-guide'
/** Sent on window when the guide is asked to come back, so a guide already on screen re-reads its progress. */
export const GUIDE_RESET_EVENT = 'k8scnvs-guide-reset'

export const GUIDE_STEPS: readonly GuideStep[] = [
  { id: 'edit', text: 'Change a value in the YAML, such as replicas. The diagram follows as you type.', action: 'Go to the YAML' },
  { id: 'path', text: 'Pick a card to light up everything it is connected to.', action: 'Show me' },
  { id: 'simulate', text: 'Try a what-if: scale, fail a Pod or trace the network. Your YAML stays as it is.', action: 'Open Simulation' },
  { id: 'import', text: 'Bring your own files: YAML, a folder or a ZIP. They stay in this browser.', action: 'Import' },
]

const FRESH_PROGRESS: GuideProgress = { done: [], hidden: false }
const STEP_IDS: readonly string[] = GUIDE_STEPS.map((step) => step.id)

function isStepId(value: unknown): value is GuideStepId {
  return typeof value === 'string' && STEP_IDS.includes(value)
}

/** Reads saved progress. Anything unexpected counts as a fresh start, so a damaged value never breaks the Studio. */
export function parseProgress(text: string | null | undefined): GuideProgress {
  if (typeof text !== 'string') return { ...FRESH_PROGRESS, done: [] }
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return { ...FRESH_PROGRESS, done: [] }
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return { ...FRESH_PROGRESS, done: [] }
  const { done, hidden } = value as Record<string, unknown>
  if (!Array.isArray(done) || typeof hidden !== 'boolean') return { ...FRESH_PROGRESS, done: [] }
  if (!done.every(isStepId) || new Set(done).size !== done.length) return { ...FRESH_PROGRESS, done: [] }
  return { done: [...done], hidden }
}

/** The first step not yet done, or null when the tour is complete. */
export function nextStep(progress: GuideProgress): GuideStep | null {
  return GUIDE_STEPS.find((step) => !progress.done.includes(step.id)) ?? null
}

/** Records a step as done. Returns the same object when nothing changes. */
export function markDone(progress: GuideProgress, id: GuideStepId): GuideProgress {
  if (progress.done.includes(id)) return progress
  return { ...progress, done: [...progress.done, id] }
}

/** Reads the saved progress. Blocked storage means a fresh start for this visit. */
export function loadProgress(): GuideProgress {
  try {
    return parseProgress(window.localStorage.getItem(GUIDE_STORAGE_KEY))
  } catch {
    // Storage can be blocked in hardened browser contexts; the guide then works for this page only.
    return { ...FRESH_PROGRESS, done: [] }
  }
}

/** Saves progress. Blocked storage loses the memory, not the work. */
export function saveProgress(progress: GuideProgress): void {
  try {
    window.localStorage.setItem(GUIDE_STORAGE_KEY, JSON.stringify(progress))
  } catch {
    // The guide still works until the page closes; nothing the person made is lost.
  }
}

/** Brings the guide back from the start, wherever it is on screen. */
export function showGuide(): void {
  saveProgress({ ...FRESH_PROGRESS, done: [] })
  window.dispatchEvent(new Event(GUIDE_RESET_EVENT))
}

/** The resource the "Show me" action selects: a Service, else a workload, else the first resource. */
export function pickShowcaseNode(nodes: readonly ResourceNode[]): ResourceNode | null {
  return nodes.find((node) => node.kind === 'Service')
    ?? nodes.find((node) => node.category === 'workload')
    ?? nodes[0]
    ?? null
}
