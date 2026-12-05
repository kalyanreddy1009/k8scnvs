import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
import { createHelperPairingMiddleware } from './vite.helper.ts'

export default defineConfig({
  plugins: [react(), {
    name: 'kubecanvas-helper-pairing',
    configureServer(server) {
      const sessionFile = process.env.KUBECANVAS_HELPER_SESSION_FILE
      const origin = process.env.KUBECANVAS_HELPER_ORIGIN
      if (!sessionFile || !origin) return
      server.middlewares.use(
        '/__kubecanvas/helper-session',
        createHelperPairingMiddleware(sessionFile, origin),
      )
    },
  }],
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
  },
})
