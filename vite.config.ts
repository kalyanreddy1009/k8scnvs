import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
import { createHelperPairingMiddleware } from './vite.helper.ts'

const LOGIC_TESTS = [
  'src/{core,docs,examples,ingestion,schema,styles,workers}/**/*.test.ts',
  'src/learning/{catalog,advancedLessons}.test.ts',
  'scripts/**/*.test.mjs',
]

export default defineConfig({
  // The app, and the page that introduces it to a new visitor.
  build: { rolldownOptions: { input: ['index.html', 'welcome/index.html'] } },
  // Module workers can load a Kubernetes schema when a file needs it. The default format packs all of them, 13 MB, into one.
  worker: { format: 'es' },
  define: { __K8SCNVS_VERSION__: JSON.stringify(process.env.K8SCNVS_VERSION ?? '') },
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
    // The schema and archive tests do real work, which takes longer while the computer is busy.
    testTimeout: 20_000,
    // Starting a simulated browser takes far longer than most tests, so only the files that need one get it.
    projects: [
      { extends: true, test: { name: 'logic', environment: 'node', include: LOGIC_TESTS } },
      { extends: true, test: { name: 'browser', environment: 'jsdom', include: ['src/**/*.test.{ts,tsx}'], exclude: LOGIC_TESTS } },
    ],
  },
})
