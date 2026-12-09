import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
import { createHelperPairingMiddleware } from './vite.helper.ts'

export default defineConfig({
  plugins: [react(), {
    name: 'kubecanvas-helper-pairing',
    configureServer(server) {
      const sessionFile = process.env.KUBECANVAS_HELPER_SESSION_FILE
      const origin = process.env.KUBECANVAS_HELPER_ORIGIN
      if (sessionFile && origin) {
        server.middlewares.use(
          '/__kubecanvas/helper-session',
          createHelperPairingMiddleware(sessionFile, origin),
        )
      }
      const clusterSessionFile = process.env.KUBECANVAS_CLUSTER_SESSION_FILE
      const clusterOrigin = process.env.KUBECANVAS_CLUSTER_ORIGIN
      if (clusterSessionFile && clusterOrigin) {
        server.middlewares.use(
          '/__kubecanvas/cluster-session',
          createHelperPairingMiddleware(clusterSessionFile, clusterOrigin),
        )
      }
    },
  }],
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.mjs'],
  },
})
