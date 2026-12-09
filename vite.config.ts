import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
import { createHelperPairingMiddleware } from './vite.helper.ts'

export default defineConfig({
  plugins: [react(), {
    name: 'k8scnvs-helper-pairing',
    configureServer(server) {
      const sessionFile = process.env.K8SCNVS_HELPER_SESSION_FILE
      const origin = process.env.K8SCNVS_HELPER_ORIGIN
      if (sessionFile && origin) {
        server.middlewares.use(
          '/__k8scnvs/helper-session',
          createHelperPairingMiddleware(sessionFile, origin),
        )
      }
      const clusterSessionFile = process.env.K8SCNVS_CLUSTER_SESSION_FILE
      const clusterOrigin = process.env.K8SCNVS_CLUSTER_ORIGIN
      if (clusterSessionFile && clusterOrigin) {
        server.middlewares.use(
          '/__k8scnvs/cluster-session',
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
