// SPDX-License-Identifier: AGPL-3.0-only
import envtestTeardown from '../e2e-cluster/globalTeardown'

export default async function globalTeardown() {
  const globals = globalThis as Record<string, unknown>
  const appCleanup = globals.__m6AIAppCleanup as (() => Promise<void>) | undefined
  const fixtureCleanup = globals.__m6AIFixtureCleanup as (() => Promise<void>) | undefined
  try {
    await appCleanup?.()
  } finally {
    delete globals.__m6AIAppCleanup
    try {
      await fixtureCleanup?.()
    } finally {
      delete globals.__m6AIFixtureCleanup
      delete process.env.K8SCNVS_AI_E2E_CAPTURE
      await envtestTeardown()
    }
  }
}
