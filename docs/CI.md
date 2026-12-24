# Continuous integration quality gates

`.github/workflows/quality.yml` is the M1–M7 CI gate. It runs only for `pull_request` and manual `workflow_dispatch`; there is deliberately no `push` trigger. Both jobs have timeouts and only `contents: read` permission. Checkout does not persist GitHub credentials. The workflow neither reads repository secrets nor prints credentials.

Run the local contract check after changing the workflow:

```sh
node --check scripts/check-workflow.mjs
node scripts/check-workflow.mjs
```

The checker parses the YAML and asserts the exact jobs and commands, all five browser suites, five consecutive performance runs, official full-length action SHAs, read-only permissions, allowed triggers, absence of secret interpolation/credential echo, artifact retention, pinned kind inputs, conditional container gates, and cleanup assertions.

## Verified action and tool pins

On 2026-12-08, the following tag references were resolved through the GitHub API and returned these commit objects. The workflow uses the full commits, not mutable tags.

| Action | Release | GitHub API-verified commit |
| --- | --- | --- |
| `actions/checkout` | v7.0.1 | `3d3c42e5aac5ba805825da76410c181273ba90b1` |
| `actions/setup-node` | v7.2.0 | `8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce` |
| `actions/setup-go` | v7.1.0 | `d8cbb8045d7f43706b9177cceb36c1f91a6644d5` |
| `actions/upload-artifact` | v7.0.2 | `cf430e030ddbb5b0abf93d22962f4752f3646cd9` |

The API endpoints are `https://api.github.com/repos/<owner>/<repository>/git/ref/tags/<tag>` under the corresponding official `actions` repository. No third-party action is used.

Node.js is pinned to **26.13.1** and Go to **1.27.4**. Ubuntu downloads kind **0.33.0** from its official release and verifies the Linux AMD64 asset against SHA-256 `aee6151561422756b764a4ae28e7f44cda5af5a9eead3cc9985112b1de8d8e0d`, published by the GitHub release API. `scripts/kind-m6.mjs` separately pins `kindest/node:v1.37.0@sha256:a1ed56cfb0e7b93589bdf97c8cd566405a265939e3620fc4f5de89adff580ae5`.

## Windows quality job

`windows-quality` uses `windows-latest`, `pwsh`, and a 90-minute timeout. In order, it:

1. Checks out the change and installs the pinned Node.js and Go toolchains.
2. Runs `npm ci` and `go mod download` from `helper/`.
3. Runs `node scripts/install-m6-tools.mjs`. The existing installer verifies the pinned Prometheus 3.16.0 and OpenTelemetry Collector 0.166.0 Windows archives before extraction.
4. Installs `setup-envtest@v0.25.3`, downloads exact envtest **1.37.0** assets with `--verify`, checks for `kube-apiserver.exe`, and exports only the asset path as `KUBEBUILDER_ASSETS`.
5. installs the Playwright Chromium browser already provided by the locked dev dependencies.
6. Runs `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, `npm run test:bundle`, and `npm audit --omit=dev`. The audit retains the existing behavior of failing on any reported production dependency advisory.
7. Runs `node scripts/check-workflow.mjs`, `npm run fmt:go`, `npm run vet:go`, and `npm run test:go`. Go tests and the later cluster suites therefore use the real envtest control plane. There is no Go race-detector invocation in this workflow; no unsupported-host race result is claimed.
8. Runs each browser suite separately:

   | Command | Gate |
   | --- | --- |
   | `npm run test:e2e` | M1–M4 and M7.2 browser regressions, including accessibility/reduced-motion coverage |
   | `npm run test:e2e:helper` | M5 real Helm/Kustomize helper workflows |
   | `npm run test:e2e:cluster` | M6 envtest cluster/watch/drift and M7 cloud-exec/credential fixture workflows |
   | `npm run test:e2e:telemetry` | M6 real local Prometheus/OpenTelemetry providers |
   | `npm run test:e2e:ai` | M6 private AI fixtures, consent, sanitization, and no-tool boundary |

   `npm run test:e2e:browsers` repeats the first suite in Firefox and WebKit. It is run locally, not by this workflow, and needs `npx playwright install firefox webkit` first.

9. Runs the unchanged production performance assertion five consecutive times in one fail-fast loop:

   ```pwsh
   node scripts/measure-m2.mjs --production --assert-targets --profile --output "docs/ci-perf-$run.json"
   ```

   `run` is 1 through 5. Each invocation writes a result and a `-cpu.json` profile. `actions/upload-artifact` retains every generated `docs/ci-perf-*.json` file for **14 days**, including results from a failed assertion. Upload is attempted with `if: always()`; no missing-file error is added when a failure occurs before the first measurement.
10. Always removes generated M6 tools, browser output, and performance files after the artifact step.

The unit, Go, and browser suites carry the earlier M1–M6 gates forward; M7 additions are exercised by those same suites rather than replaced with a reduced CI subset. AI tests use private fixtures, not a live provider. GKE/EKS exec-plugin coverage uses local fake plugins and does not claim real cloud verification.

## Ubuntu kind and container job

`linux-integration` uses `ubuntu-latest`, `bash`, and a 45-minute timeout. It installs the same pinned Node.js and Go versions, downloads the locked Go modules, and installs the checksum-verified kind binary. It does **not** install the Windows-only telemetry binaries.

The kind step first requires Docker cgroup v2 and then runs:

```sh
node scripts/kind-m6.mjs
```

That launcher creates the digest-pinned cluster, runs the real `kind-check`, deletes the cluster in its `finally` path, and checks `kind get clusters` is empty.

Once the M7.5 `Dockerfile` exists, `hashFiles('Dockerfile') != ''` activates both:

```sh
docker build -t k8scnvs:m7 .
node scripts/container-smoke.mjs
```

If a Dockerfile exists without the smoke script, CI fails rather than silently omitting the smoke gate. A final `if: always()` cleanup deletes `k8scnvs-m6`, force-removes any containers left on the disposable runner, and then independently asserts that both `kind get clusters` and `docker ps --all --quiet` are empty.

## Local validation on 2026-12-08

These commands were executed during the initial workflow-only task on the Windows development host. Later integration evidence is recorded below:

| Command | Exact result |
| --- | --- |
| `node --check scripts/check-workflow.mjs` | Exit 0; no output |
| `node scripts/check-workflow.mjs` | Exit 0; `Workflow static checks passed: triggers, permissions, official SHA-pinned actions, Windows M1-M7 gates, five performance runs, artifact retention, Ubuntu kind/container gates, and cleanup.` |
| `node scripts/install-m6-tools.mjs --self-check` | Exit 0; `M6 tool installer self-check passed` |
| `go mod download` in `helper/` | Exit 0; no output |
| `setup-envtest use --verify -p path 1.37.0` | Exit 0; resolved `%USERPROFILE%\AppData\Local\kubebuilder-envtest\k8s\1.37.0-windows-amd64` |
| `npm run typecheck` | Exit 0 |
| `npm run fmt:go` | Exit 0; `gofmt check passed` |
| `npm run vet:go` | Exit 0 |
| `npm audit --omit=dev` | Exit 0; `found 0 vulnerabilities` |
| `npm run build` | Exit 0; 3,327 modules transformed and production build completed; existing chunk-size/directive warnings remained non-fatal |
| `npm run test:bundle` | Initial task: **244,863 / 350,000 bytes**; integrated build: **244,881 bytes**, with `forbiddenLanguages: []` and `forbiddenWorkers: []` |
| `npm run lint` | Initial concurrent failure on an unused reduced-motion local; final integrated reruns exit 0 |

### Not locally verified

- **GitHub-hosted execution itself has not run.** No claim is made that either hosted job passed. The action commits and kind release digest were verified through GitHub APIs, but the actions were not executed locally.
- `npm ci`, the full M6 archive download/extraction, and Chromium installation were not repeated; only the installer's self-check and existing envtest asset resolution were run.
- The initial workflow task did not duplicate the unit/Go/browser/performance matrix. Main-session integration later executed the results below. Ubuntu/bash behavior and GitHub-hosted execution were not run on this Windows host.
- The initial container smoke predated the additive `/v1/cluster/exec/prepare` proxy route. The later current-revision rerun below includes that route and both default-disabled helper checks.
- No live AI provider or real GKE/EKS service was contacted, and no Go race result is claimed.

### Integrated follow-up evidence

- Unit suite: **58 files, 928 tests passed**. Typecheck and final integrated lint pass.
- Full Go fmt/vet/test, `go mod tidy -diff`, and `go mod verify` pass, including real fake-plugin success/refresh/timeout/output/environment cases.
- Browser suites: **85/85 main**, **10/10 M5 helper**, **20/20 cluster** (including 2 real-token and 2 cloud-confirmation tests), and **4/4 real telemetry** pass. AI remains a final user-managed fixture step.
- Production build passes with 3,328 modules; `npm run test:bundle` reports **244,881 initial gzip bytes** and `npm audit --omit=dev` reports **0 vulnerabilities**.
- `npm run test:kind` completed all eight real checks at `03ee389` and printed `No kind clusters found.`
- The current-revision container build and four-container smoke passed static app/health, non-root UID, both default-disabled pairing paths, M5-only and cluster-only real proxied health, dual-helper token routing, credential-safe logs, the additive prepare route, and cleanup. The image was not pushed.
- The final production series at `03ee389` **failed** with longest import/layout tasks **116/134/111/93/88 ms** and at least one task over 100 ms in every run. Every result and profile is retained in `docs/M7_PERFORMANCE.md`; no assertion was changed. The full M1–M7 independent security audit and final AI fixture are still pending, so M7 is not accepted.
