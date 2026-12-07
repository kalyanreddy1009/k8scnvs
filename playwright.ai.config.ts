import { defineConfig } from '@playwright/test'

// Ollama is credential-free; never inherit a credential into this test-only lifecycle.
delete process.env.KUBECANVAS_AI_API_KEY

export default defineConfig({
  testDir: './e2e-ai',
  testMatch: '**/*.spec.ts',
  globalSetup: './e2e-ai/globalSetup.ts',
  globalTeardown: './e2e-ai/globalTeardown.ts',
  fullyParallel: false,
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:5177',
    browserName: 'chromium',
    headless: true,
    viewport: { width: 1280, height: 900 },
    trace: 'off',
  },
})
