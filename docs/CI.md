# Continuous integration

`.github/workflows/quality.yml` runs the quality gates on pull requests and on manual `workflow_dispatch`. It has no `push` trigger. Each job has a timeout and only `contents: read` permission. Checkout does not keep GitHub credentials, and the workflow does not read repository secrets.

Check the workflow contract locally after changing it:

```sh
node scripts/check-workflow.mjs
```

The checker parses the YAML and asserts the triggers, permissions, pinned actions, commands, artifact retention and cleanup steps.

## Pinned actions and tools

- Actions are pinned to full commit SHAs: `actions/checkout`, `actions/setup-node`, `actions/setup-go` and `actions/upload-artifact`. No third-party action is used.
- Node.js is pinned to 26.13.1 and Go to 1.27.4.
- The Ubuntu job installs kind 0.33.0 from its official release and checks the SHA-256 of the Linux AMD64 asset. The kind node image is pinned by digest in `scripts/kind.mjs`.

## Windows quality job

The `windows-quality` job runs on `windows-latest` with a 90-minute timeout. It runs, in order:

1. Installs the pinned Node.js and Go toolchains, then `npm ci` and `go mod download` in `helper/`.
2. Installs the checksum-verified test tools with `node scripts/install-test-tools.mjs`. These are Prometheus and the OpenTelemetry Collector.
3. Downloads the pinned envtest 1.37.0 assets with verification, and sets `KUBEBUILDER_ASSETS`.
4. Installs Playwright Chromium.
5. Runs `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, `npm run test:bundle` and `npm audit --omit=dev`.
6. Runs the workflow check, `npm run fmt:go`, `npm run vet:go` and `npm run test:go`. The Go tests use the real envtest control plane.
7. Runs each browser suite separately:

   | Command | Covers |
   | --- | --- |
   | `npm run test:e2e` | Core browser app, including accessibility and reduced motion |
   | `npm run test:e2e:helper` | Helm and Kustomize workflows with the rendering helper |
   | `npm run test:e2e:cluster` | Cluster explorer, watch and drift, and cloud-exec and credential fixtures |
   | `npm run test:e2e:telemetry` | Prometheus and OpenTelemetry Collector providers |
   | `npm run test:e2e:ai` | AI fixtures: consent, sanitising and the no-tool boundary |

8. Runs the production performance check five times in a row, with `node scripts/measure-performance.mjs --production --assert-targets --profile`. Each run writes a result and a CPU profile. The results are kept for 14 days, including after a failed run. See [Performance](PERFORMANCE.md).
9. Removes generated tools, browser output and performance files.

AI tests use fixtures, not a live provider. Cloud exec tests use local fake plugins.

Firefox and WebKit are not part of this workflow. `npm run test:e2e:browsers` runs the core suite in them locally, after `npx playwright install firefox webkit`.

## Ubuntu kind and container job

The `linux-integration` job runs on `ubuntu-latest` with `bash` and a 45-minute timeout. It does not install the Windows test tools.

- It requires Docker cgroup v2, then runs `node scripts/kind.mjs`. The script creates a pinned cluster, runs the real checker and deletes the cluster in a `finally` path.
- When a `Dockerfile` exists, the job builds the image and runs `node scripts/container-smoke.mjs`. The job fails if the Dockerfile exists without the smoke script.
- A final `if: always()` step deletes the kind cluster, removes leftover containers on the runner, and checks that no clusters or containers remain.

## Status

The workflow is checked statically by `scripts/check-workflow.mjs`, and each command has been run locally. It has not yet run on GitHub-hosted runners. The first hosted run is the real verification, and the result should be recorded here when it is known.
