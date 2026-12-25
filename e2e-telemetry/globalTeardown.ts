// SPDX-License-Identifier: AGPL-3.0-only
import envtestTeardown from '../e2e-cluster/globalTeardown'

export default async function globalTeardown() {
  const globals = globalThis as Record<string, unknown>
  const cleanup = globals.__telemetryCleanup as (() => Promise<void>) | undefined
  try {
    await cleanup?.()
  } finally {
    delete globals.__telemetryCleanup
    await envtestTeardown()
  }
}
