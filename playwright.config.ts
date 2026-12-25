import { defineConfig } from '@playwright/test'
import { returningVisitor } from './e2e/returningVisitor'

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 45_000,
  expect: { timeout: 12_000 },
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:5173',
    storageState: returningVisitor('http://127.0.0.1:5173'),
    browserName: 'chromium',
    headless: true,
    viewport: { width: 1280, height: 800 },
    // The app follows the system theme, so the tests say which one they start in.
    colorScheme: 'dark',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1 --port 5173 --bypass-lock',
    url: 'http://127.0.0.1:5173',
    reuseExistingServer: true,
    timeout: 30_000,
  },
})
