import { defineConfig } from '@playwright/test'
import { returningVisitor } from './e2e/returningVisitor'

export default defineConfig({
  testDir: './e2e-telemetry',
  testMatch: '**/*.spec.ts',
  globalSetup: './e2e-telemetry/globalSetup.ts',
  globalTeardown: './e2e-telemetry/globalTeardown.ts',
  fullyParallel: false,
  workers: 1,
  timeout: 180_000,
  expect: { timeout: 30_000 },
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:5176',
    storageState: returningVisitor('http://127.0.0.1:5176'),
    browserName: 'chromium',
    headless: true,
    viewport: { width: 1280, height: 900 },
    // The app follows the system theme, so the tests say which one they start in.
    colorScheme: 'dark',
    trace: 'off',
  },
})
