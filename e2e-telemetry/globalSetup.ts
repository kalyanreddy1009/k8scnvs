// SPDX-License-Identifier: AGPL-3.0-only
import envtestSetup from '../e2e-cluster/globalSetup'
import envtestTeardown from '../e2e-cluster/globalTeardown'
import { prepareGoPath, startTelemetryLifecycle } from './lifecycle'

export default async function globalSetup() {
  prepareGoPath()
  try {
    await envtestSetup()
    const cleanup = await startTelemetryLifecycle()
    ;(globalThis as Record<string, unknown>).__m6TelemetryCleanup = cleanup
  } catch (error) {
    await envtestTeardown()
    throw error
  }
}
