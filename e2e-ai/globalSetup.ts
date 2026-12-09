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
    globals.__m6AIFixtureCleanup = fixture.cleanup
    process.env.K8SCNVS_AI_E2E_CAPTURE = fixture.capturePath
    const app = await startAIApp()
    globals.__m6AIAppCleanup = app.cleanup
    console.log('AI FIXTURE READY endpoint=http://127.0.0.1:11434 capture=private model=m6-sanitized-test live-provider-verification=no')
  } catch (error) {
    const appCleanup = globals.__m6AIAppCleanup as (() => Promise<void>) | undefined
    const fixtureCleanup = globals.__m6AIFixtureCleanup as (() => Promise<void>) | undefined
    await appCleanup?.()
    await fixtureCleanup?.()
    delete globals.__m6AIAppCleanup
    delete globals.__m6AIFixtureCleanup
    delete process.env.K8SCNVS_AI_E2E_CAPTURE
    await envtestTeardown()
    throw error
  }
}
