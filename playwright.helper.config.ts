import { defineConfig } from '@playwright/test'
import { returningVisitor } from './e2e/returningVisitor'

export default defineConfig({
  testDir: './e2e-helper',
  fullyParallel: false,
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:5174',
    storageState: returningVisitor('http://127.0.0.1:5174'),
    browserName: 'chromium',
    headless: true,
    viewport: { width: 1280, height: 900 },
    // The app follows the system theme, so the tests say which one they start in.
    colorScheme: 'dark',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'npm run helper:dev -- --host 127.0.0.1 --port 5174 --strictPort --bypass-lock',
    url: 'http://127.0.0.1:5174',
    reuseExistingServer: false,
    timeout: 60_000,
  },
})
