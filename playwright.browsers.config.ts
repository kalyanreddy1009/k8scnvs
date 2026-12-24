import { defineConfig } from '@playwright/test'
import base from './playwright.config'

// The main suite in the engines behind Firefox and Safari.
export default defineConfig({
  ...base,
  // Opening browser storage can take 20 seconds in Firefox when its temporary files are on a hard disk.
  timeout: 120_000,
  expect: { timeout: 40_000 },
  projects: [
    { name: 'firefox', use: { browserName: 'firefox' } },
    {
      name: 'webkit',
      // Playwright's WebKit on Windows sometimes stops drawing, even on a plain page.
      retries: 1,
      use: {
        browserName: 'webkit',
        // Playwright's WebKit reports a Mac, where the editor expects Cmd. The tests press Ctrl.
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15',
      },
    },
  ],
})
