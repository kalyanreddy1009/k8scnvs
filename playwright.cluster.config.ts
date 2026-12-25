import { defineConfig } from '@playwright/test'
import { returningVisitor } from './e2e/returningVisitor'

export default defineConfig({
  testDir: './e2e-cluster',
  globalSetup: './e2e-cluster/globalSetup.ts',
  globalTeardown: './e2e-cluster/globalTeardown.ts',
  fullyParallel: false,
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:5175',
    storageState: returningVisitor('http://127.0.0.1:5175'),
    browserName: 'chromium',
    headless: true,
    viewport: { width: 1280, height: 900 },
    // The app follows the system theme, so the tests say which one they start in.
    colorScheme: 'dark',
    trace: 'off',
  },
  webServer: {
    command: 'npm run cluster:dev -- --host 127.0.0.1 --port 5175 --strictPort --bypass-lock',
    url: 'http://127.0.0.1:5175',
    reuseExistingServer: false,
    timeout: 60_000,
  },
})
