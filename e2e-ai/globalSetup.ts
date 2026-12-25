// SPDX-License-Identifier: AGPL-3.0-only
import envtestSetup from '../e2e-cluster/globalSetup'
import envtestTeardown from '../e2e-cluster/globalTeardown'
import { startAIApp } from './app'
import { prepareGoPath } from './environment'
import { startAIFixture } from './fixture'

export default async function globalSetup() {
  prepareGoPath()
  const globals = globalThis as Record<string, unknown>
  try {
    await envtestSetup()
    const fixture = await startAIFixture()
    globals.__aiFixtureCleanup = fixture.cleanup
    process.env.K8SCNVS_AI_E2E_CAPTURE = fixture.capturePath
    const app = await startAIApp()
    globals.__aiAppCleanup = app.cleanup
    console.log('AI FIXTURE READY endpoint=http://127.0.0.1:11434 capture=private model=sanitized-test live-provider-verification=no')
  } catch (error) {
    const appCleanup = globals.__aiAppCleanup as (() => Promise<void>) | undefined
    const fixtureCleanup = globals.__aiFixtureCleanup as (() => Promise<void>) | undefined
    await appCleanup?.()
    await fixtureCleanup?.()
    delete globals.__aiAppCleanup
    delete globals.__aiFixtureCleanup
    delete process.env.K8SCNVS_AI_E2E_CAPTURE
    await envtestTeardown()
    throw error
  }
}
