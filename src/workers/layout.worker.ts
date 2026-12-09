// SPDX-License-Identifier: AGPL-3.0-only
import { calculateElkLayout } from './layoutEngine'

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent) => void) | null
  postMessage: (value: unknown) => void
}

scope.onmessage = async (event) => {
  try {
    scope.postMessage({ positions: await calculateElkLayout(event.data) })
  } catch {
    scope.postMessage({ error: 'ELK could not calculate this graph layout.' })
  }
}
