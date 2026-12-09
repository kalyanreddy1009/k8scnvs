// SPDX-License-Identifier: AGPL-3.0-only
import type { LayoutJobInput } from './layoutEngine'

export interface LayoutJob {
  promise: Promise<Record<string, { x: number; y: number }>>
  cancel: () => void
}

export function runLayout(input: LayoutJobInput): LayoutJob {
  const fallback = () => import('./layoutEngine').then(({ calculateElkLayout }) => calculateElkLayout(input))
  if (typeof Worker === 'undefined') {
    return { promise: fallback(), cancel: () => undefined }
  }

  let cancelled = false
  let worker: Worker
  try {
    worker = new Worker(new URL('./layout.worker.ts', import.meta.url), { type: 'module' })
  } catch {
    return { promise: fallback(), cancel: () => undefined }
  }
  let rejectJob: ((error: unknown) => void) | undefined
  const promise = new Promise<Record<string, { x: number; y: number }>>((resolve, reject) => {
    rejectJob = reject
    const recover = (event?: ErrorEvent) => {
      event?.preventDefault()
      worker.terminate()
      if (!cancelled) fallback().then(resolve, reject)
    }
    worker.onmessage = (event: MessageEvent) => {
      if (event.data.error) recover()
      else {
        resolve(event.data.positions)
        worker.terminate()
      }
    }
    worker.onerror = recover
    try {
      worker.postMessage(input)
    } catch {
      recover()
    }
  })
  return {
    promise,
    cancel: () => {
      cancelled = true
      rejectJob?.(new DOMException('Layout superseded', 'AbortError'))
      worker.terminate()
    },
  }
}
