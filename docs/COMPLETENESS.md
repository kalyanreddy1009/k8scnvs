# Completeness audit

This audit lists every feature promised in [ROADMAP.md](ROADMAP.md) (Phases 0-8, milestones M1-M7) and [FUNCTIONALITY.md](FUNCTIONALITY.md), with an honest status, the evidence behind it, and the place a user finds it. It is a code-and-test audit, not a new test run: evidence cells name the test or e2e spec that exercises the feature, and statuses were assigned only where that file or the implementing code path exists in the repository.

Status key:

- **Complete**: implemented, with a unit, e2e, or Go test that covers it.
- **Partial**: implemented with a documented limit or a known divergence.
- **Not verified**: implemented and fixture-tested, but never exercised against the real external system.
- **Missing**: promised or required, not present in the code.

Playwright suites are named by directory: `e2e/` (main, helper-free), `e2e-helper/` (Helm and Kustomize helper), `e2e-cluster/` (envtest cluster), `e2e-telemetry/` (real Prometheus and OTel Collector), `e2e-ai/` (AI fixtures). Unit tests are Vitest files under `src/`; helper tests are Go files under `helper/`. Counts and run output are recorded in [ACCEPTANCE.md](ACCEPTANCE.md), [SECURITY_REVIEW.md](SECURITY_REVIEW.md), and the `M*_PERFORMANCE.md` files; this audit does not restate them as fresh results.

## Phases 0-2: foundation, shell, first graph (M1)

| Feature | Status | Evidence | User-visible entry point |
| --- | --- | --- | --- |
| Toolchain, tokens, local fonts, ESLint, Vitest | Complete | `package.json` scripts, `src/styles/contrast.test.ts`, `eslint.config.js` | `npm run dev`, `npm test` |
| Dark and light workbench, rail, explorer, graph, editor, inspector, diagnostics | Complete | `src/App.m1.test.tsx`, `e2e/responsive.spec.ts`, `e2e/workflows.spec.ts` | Architecture Studio |
| Pure YAML parsing, normalization, located diagnostics | Complete | `src/core/m1.test.ts`, `src/core/index.test.ts` | YAML editor, Diagnostics panel |
| Deployment to ReplicaSet to Pod expansion (`inferred` edges), 100-Pod cap, global 500-node cap | Complete | `src/core/m1-graph.test.ts`, `e2e/graph-advanced.spec.ts` | Graph canvas |
| Service selector edges with `matchedLabels`, no-match warnings, selectorless and ExternalName explanations | Complete | `src/core/m1.test.ts`, `e2e/workflows.spec.ts` (breaks and repairs a Service selector) | Graph, Diagnostics, Inspector |
| targetPort diagnostics, YAML merge keys, interoperability warnings | Complete | `src/core/m1.test.ts` | Diagnostics panel |
| Last-valid graph on invalid YAML, per-document stale state, 350 ms debounce | Complete | `src/store/m1.test.ts`, `e2e/workflows.spec.ts` (retains invalid YAML and recovers) | Stale banner "Showing last valid configuration" |
| Previous-project isolation after a bad import | Complete | `src/store/m1.test.ts`, `e2e/workflows.spec.ts` | "No valid configuration yet" banner |
| Secret redaction in graph and inspector | Complete | `src/core/m1.test.ts`, `src/components/Inspector.m1.test.tsx`, `testdata/secret.yaml` | Inspector |
| Keyboard inspection, ARIA tabs, mobile explorer drawer | Complete | `src/components/Inspector.tabs.m1.test.tsx`, `e2e/workflows.spec.ts`, `e2e/responsive.spec.ts` | Graph, Inspector, top bar |
| Unsaved-change and not-saved leave-page warning | Complete | `src/App.m1.test.tsx`, `e2e/persistence-workflows.spec.ts` | Browser leave prompt |
| Real Deployment and Service live graph without fabricated observed data | Complete | `src/core/m1-graph.test.ts`; observed provenance only from the cluster helper | Graph canvas |

## Phase 1 and M2: files, projects, schemas, workers

| Feature | Status | Evidence | User-visible entry point |
| --- | --- | --- | --- |
| Multi-file tabs, cross-file selectors, exact identity (group + kind + namespace + name), duplicate diagnostics | Complete | `src/core/m2-files.test.ts`, `src/store/m2-files.test.ts`, `e2e/multi-file.spec.ts` | File tabs in the editor |
| Versioned IndexedDB projects: create, rename, reopen, delete, autosave, variants, saved layouts | Complete | `src/store/m2-persistence.test.ts`, `e2e/persistence-workflows.spec.ts`, `e2e/persistence-repository.spec.ts` | Top bar "Manage saved projects" |
| Secret persistence default-deny, opt-in, revocation deletes stored source | Complete | `src/persistence/secrets.test.ts`, `e2e/persistence-repository.spec.ts`, `e2e/persistence-workflows.spec.ts` | Saved projects dialog "Persist raw Secret source in this browser" |
| Quota, blocked-upgrade, unavailable-storage and two-tab conflict handling | Complete | `e2e/persistence-repository.spec.ts`, `e2e/persistence-workflows.spec.ts` | Persistence status in the explorer |
| Schema migration v1 to v2 with readable backup | Complete | `e2e/persistence-repository.spec.ts` (migrates version 1) | Automatic on open |
| Legacy-name data migration to `k8scnvs` keys | Complete | `src/persistence/legacyMigration.test.ts` | Automatic on first load |
| Safe folder and ZIP import (streamed limits, traversal, zip bombs) | Complete | `src/ingestion/archives.test.ts`, `e2e/ingestion.spec.ts` | Top bar "Import folder" and "Import ZIP" |
| Import cannot overwrite edits made during a pending read | Complete | `e2e/import-race.spec.ts` | Top bar import |
| Offline schema validation, completion, formatting; `schema unavailable` for unknown kinds | Complete | `src/schema/schema.test.ts`, `src/store/m2-schema.test.ts`, `e2e/schema.spec.ts` | YAML editor |
| Core module split behind `src/core/index.ts`, no UI imports in core | Complete | `src/core/index.test.ts`; code path checked by search, no React, Zustand, Monaco or React Flow import exists under `src/core` (no lint rule enforces it) | Not user-visible |
| Cancellable analysis and layout workers with safe fallback | Complete | `src/workers/workerErrors.test.ts`, `e2e/workers.spec.ts` | Automatic |
| Lazy Monaco editor, bundle budget under 350 KB gzip initial | Complete | `e2e/lazy-editor.spec.ts`, `scripts/check-bundle.mjs` (`npm run test:bundle`) | Automatic |
| Backend boundary contract (documentation) | Complete | `src/docs/backend-contract.test.ts`, [ARCHITECTURE.md](ARCHITECTURE.md) | Docs |
| Accounts and a cloud project service | Missing | Declared out of scope in [ROADMAP.md](ROADMAP.md) Phase 1 and Phase 7 | None |

## Phase 3 and M3: resource coverage, views, inspector, exports

| Feature | Status | Evidence | User-visible entry point |
| --- | --- | --- | --- |
| Kind registry, one module per API group + kind | Complete | `src/core/registry.test.ts`, `src/core/kinds/expansion.test.ts` | Graph, Inspector |
| Reference semantics with `not found in this project`, wrong-namespace cases | Complete | `src/core/m3-references.test.ts`, `e2e/references.spec.ts` | Graph relationships, Inspector |
| StatefulSet ordinals and claims, DaemonSet without invented Pods, Job and CronJob | Complete | `src/core/kinds/expansion.test.ts`, `e2e/references.spec.ts` | Graph |
| 27 pinned v1.34.12 schemas (lazy) | Partial | `src/schema/schema.test.ts`, 27 files in `src/schema/schemas/`; CRDs, Gateway API, Knative and custom resources report `schema unavailable` by design | YAML editor diagnostics |
| Seven views of one graph, filters, search, boundaries, persisted positions | Complete | `src/components/graphViews.test.ts`, `e2e/views.spec.ts` | Graph header view selector |
| Applicable inspector tabs with roving keyboard and axe | Complete | `src/components/Inspector.m3.test.tsx`, `e2e/inspector.spec.ts` | Inspector |
| SVG, PNG, PDF diagram export; inventory, relationship, source and project JSON | Complete | `src/exporters/diagram.test.ts`, `src/exporters/pdf.test.ts`, `src/exporters/reports.test.ts`, `e2e/exports.spec.ts` | Top bar "Export" menu |
| Source and project export confirmation when Secrets are present | Complete | `e2e/exports.spec.ts` | Export confirmation dialog |
| Raster and download helpers | Partial | No dedicated unit tests for `src/exporters/raster.ts` or `download.ts`; covered through `e2e/exports.spec.ts` (noted as residual risk in [SECURITY_REVIEW.md](SECURITY_REVIEW.md)) | Export menu |
| Main-thread performance target (0 tasks over 100 ms at 500 nodes) | Partial | `scripts/measure-m2.mjs`, [M3_PERFORMANCE.md](M3_PERFORMANCE.md); see M7 row below for later regressions | Automatic |

## Phase 5 and M4: learning and simulation

| Feature | Status | Evidence | User-visible entry point |
| --- | --- | --- | --- |
| 27-lesson catalog (8 beginner, 10 intermediate, 9 advanced), each with eight parts | Complete | `src/learning/catalog.test.ts`, `src/learning/advancedLessons.test.ts` | Learning Lab |
| First three lessons end to end with real Monaco, scenario G, saved progress | Complete | `e2e/learning.spec.ts` | Learning Lab |
| Six simulation families labelled Simulated | Complete | `src/core/simulation.test.ts`, `src/core/workloadSimulation.test.ts`, `src/core/schedulingSimulation.test.ts`, `src/core/networkSimulation.test.ts`, `src/core/storageSimulation.test.ts`, `e2e/simulation.spec.ts` | Simulation Lab |
| Real field-level change summaries without scalar values | Complete | `src/core/changeSummary.test.ts`, `src/store/changeSummary.test.ts` | "What changed" notice |
| Sanitized progress, reset, learning export | Complete | `src/learning/progress.test.ts`, `e2e/learning.spec.ts` | Learning Lab, Export menu "Learning progress (JSON)" |
| Labs responsive and accessible at 375, 768, 1280 px in both themes | Complete | `e2e/labs-responsive.spec.ts` | Learning Lab, Simulation Lab |
| Simulated graphs rejected by diagram and relationship exporters | Complete | `src/exporters/diagram.test.ts`, `src/exporters/reports.test.ts` | Export menu |

## Phase 4 and M5: Helm and Kustomize

| Feature | Status | Evidence | User-visible entry point |
| --- | --- | --- | --- |
| Official in-process Helm rendering (values, overrides, vendored dependencies) | Complete | `helper/internal/app/render_test.go` with CLI goldens in `helper/internal/app/testdata/`, `e2e-helper/rendering.spec.ts` | Helm Explorer, "Helm charts" tab |
| Official in-process Kustomize rendering (bases, overlays, patches, generators) | Complete | `helper/internal/app/render_test.go`, `e2e-helper/rendering.spec.ts` | Helm Explorer, "Kustomize" tab |
| No remote content downloaded | Complete | `helper/internal/app/render_test.go`, `helper/internal/app/hardening_test.go` | Helm Explorer warnings |
| Authenticated loopback helper (Host, Origin, session token, preflight) | Complete | `helper/internal/app/server_test.go`, `src/docs/helperPairing.test.ts`, `src/rendering/client.test.ts` | Automatic pairing |
| Worker isolation: Job Object or process group, job directory permissions, timeouts, cancellation | Complete | `helper/internal/app/worker_test.go`, `worker_windows_test.go`, `helper/internal/isolate/*_test.go` | "Cancel render" |
| Bounded chart and overlay ingestion (folder, ZIP, tar, tgz) | Complete | `src/ingestion/renderFiles.test.ts`, `e2e-helper/rendering.spec.ts` | Helm Explorer import buttons |
| Atomic rendered variants and real render comparison | Complete | `src/store/renderedVariants.test.ts`, `src/rendering/compare.test.ts`, `e2e-helper/rendering.spec.ts` | "Open rendered architecture", "Compare renders" |
| Layered Secret redaction of rendered output | Complete | `src/rendering/redact.test.ts`, `helper/internal/app/validation_test.go` | Automatic |
| Helper-absent behaviour is explicit | Complete | `e2e/rendering-absent.spec.ts` | Helm Explorer unavailable state |
| Helm Explorer responsive and accessible | Complete | `e2e-helper/rendering-responsive.spec.ts` | Helm Explorer |
| Go race detector run | Partial | `npm run test:go:race` exists but needs CGO and a C compiler, unavailable on the build host ([FUNCTIONALITY.md](FUNCTIONALITY.md) M5) | None |

## Phase 6 and M6: live cluster and drift

| Feature | Status | Evidence | User-visible entry point |
| --- | --- | --- | --- |
| Separate opt-in cluster helper and session | Complete | `helper/internal/clusterapp/server_test.go`, `helper/internal/clusterapp/startup_test.go`, `e2e/cluster-absent.spec.ts` | `npm run cluster:dev`, Cluster Explorer |
| Kubeconfig context selection, discovery, paginated List, typed allowlist, no Secrets | Complete | `helper/internal/cluster/kubeconfig_test.go`, `discovery_test.go`, `envtest_test.go`, `e2e-cluster/snapshot.spec.ts` | Cluster Explorer "Kubeconfig file" |
| Resumable Watch: bookmarks, HTTP 410 relist, reconnect, bounds | Complete | `helper/internal/cluster/watch_test.go`, `envtest_watch_test.go`, `src/cluster/watchState.test.ts`, `e2e-cluster/watch.spec.ts` | Cluster Explorer "Start watch" |
| Six-state drift (matching, modified, desired-only, observed-only, stale, unknown) | Complete | `src/observed/drift.test.ts`, `src/observed/observedGraph.test.ts`, `e2e-cluster/snapshot.spec.ts` | "Desired / observed drift" table |
| Cluster Explorer responsive and accessible | Complete | `e2e-cluster/snapshot.spec.ts` (responsive case), `src/components/ClusterExplorer.watch.test.tsx` | Cluster Explorer |
| Real kind cluster with Pods, RBAC denials, watch reconnect | Complete | `scripts/kind-m6.mjs`, `helper/cmd/kind-check/main.go` (`npm run test:kind`); recorded in [KIND.md](KIND.md). Requires Docker, not run for this audit | CLI only |
| Real Prometheus and OpenTelemetry series | Complete | `helper/internal/telemetry/provider_test.go`, `integration_test.go`, `e2e-telemetry/telemetry.spec.ts` | Cluster Explorer telemetry panel |
| Measured-traffic overlay with honest empty and unresolved states | Complete | `src/telemetry/traffic.test.ts`, `src/telemetry/TelemetryPanel.test.tsx`, `e2e-telemetry/telemetry.spec.ts` | Telemetry panel |
| AI assistant: env-only config, exact preview, per-request consent, sanitized context, unverified labelling | Complete (against fixtures) | `src/ai/context.test.ts`, `src/ai/AIAssistantPanel.test.tsx`, `helper/internal/clusterapp/ai_test.go`, `ai_security_test.go`, `ai_attack_test.go`, `e2e-ai/ai.spec.ts` | Cluster Explorer AI assistant |
| AI against a live OpenAI or Ollama model | Not verified | Only controlled local fixtures (`e2e-ai/fixture.ts`); no live provider was called ([FUNCTIONALITY.md](FUNCTIONALITY.md)) | Cluster Explorer AI assistant |

## Phase 8 and M7: hardening, cloud exec, CI, container

| Feature | Status | Evidence | User-visible entry point |
| --- | --- | --- | --- |
| Manual short-lived ServiceAccount token kubeconfig (memory only) | Complete | `src/cluster/kubeconfig.test.ts`, `e2e-cluster/credentials.spec.ts` | Cluster Explorer "Manual token" |
| Confirmed GKE and EKS exec plugin path (fixtures) | Complete (fixtures) | `helper/internal/cluster/exec_test.go`, `helper/internal/clusterapp/exec_test.go`, `e2e-cluster/cloud-exec.spec.ts` with `e2e-cluster/fakeCloudPlugin.mjs` | "Confirm cloud credential plugin" dialog |
| Real GKE and EKS clusters | Not verified | Never run against a real provider; kept NOT VERIFIED in code, UI and docs | Same dialog |
| Reduced motion across graph and CSS | Complete | `e2e/reduced-motion.spec.ts` | OS reduced-motion setting |
| Responsive and axe matrix at 375, 768, 1280 px in both themes | Complete (Chromium only) | `e2e/responsive.spec.ts`, `e2e/inspector.spec.ts`, `e2e/labs-responsive.spec.ts` | All views |
| Reproducible kind lifecycle | Complete | `scripts/kind-m6.mjs`; Docker not run for this audit | `npm run test:kind` |
| Non-root container, same-origin helper proxy, default-off helpers | Complete | `scripts/container-smoke.mjs`, `Dockerfile`, `scripts/production-server.mjs`, [CONTAINER.md](CONTAINER.md); Docker not run for this audit | `docker run`, port 8080 |
| CI workflow statically valid | Complete | `scripts/check-workflow.mjs`, `.github/workflows/quality.yml`, [CI.md](CI.md) | GitHub Actions |
| CI workflow executed on GitHub | Not verified | Never ran on GitHub-hosted runners; local execution only | GitHub Actions tab |
| Performance gate: five consecutive production runs of 500 nodes each at or under 85 ms | Partial | [M7_PERFORMANCE.md](M7_PERFORMANCE.md): final five runs 83/115/79/71/110 ms (two missed); owner accepted M7 on 2026-12-09 on quiet-machine evidence (10 of 10 import-plus-layout runs under 85 ms, one cold synchronous analysis run at 145 ms) | Automatic |
| Deployment and credential guides | Complete | [DEPLOYMENT.md](DEPLOYMENT.md), [CLUSTER_CREDENTIALS.md](CLUSTER_CREDENTIALS.md), `src/docs/roadmap.test.ts` | Docs |
| Independent M1-M7 security review with no open critical or high findings | Partial | [SECURITY_REVIEW.md](SECURITY_REVIEW.md) records component reviews; FUNCTIONALITY.md says the full-source M1-M7 audit was unfinished and carried into M8 | Docs |

## Cross-cutting and product surface

| Feature | Status | Evidence | User-visible entry point |
| --- | --- | --- | --- |
| Theme switch, persisted per browser | Complete | `src/persistence/legacyMigration.test.ts`, `e2e/responsive.spec.ts` | Top bar theme button |
| Design tokens as specified in [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) | Partial | `src/index.css` uses its own token names and several different values (for example light canvas `#eeefec`) | Whole UI |
| Rail destinations Overview, Saved Projects, Settings | Missing | Rendered disabled with "Planned — not available in this milestone" in `src/components/NavigationRail.tsx` | Navigation rail |
| Content-Security-Policy | Missing | No CSP header or meta tag in `scripts/production-server.mjs` or `index.html` | None |
| In-app link to the source repository (AGPL-3.0 section 13 in [M8_PLAN.md](M8_PLAN.md)) | Missing | No About or help surface in `src/`; searched for repository URLs and an About component | None |
| Docs describe the current state of M7 | Partial | [ROADMAP.md](ROADMAP.md) Phase 4, 6, 7, 8 text still says M6 and M7 are "pending" or "not yet accepted" and "no M8 is authorized" | Docs |

## Gaps before v1.0.0

Ranked by risk to a public release.

1. **No Content-Security-Policy (Missing).** The production server sends only `X-Content-Type-Options: nosniff` and cache headers. Assets are local and there is no CDN, but a CSP is the standard defence in depth for an app that renders user-supplied YAML and talks to loopback helpers. Needs a decision on the policy (Monaco workers and inline styles need care) and an e2e check.
2. **AGPL-3.0 section 13 source link is not in the app (Missing).** [M8_PLAN.md](M8_PLAN.md) requires the running app's About or Help surface to link to the source repository. There is no About surface yet, and the rail's Overview and Settings buttons are disabled.
3. **Real GKE and EKS exec are Not verified.** The exec path is fixture-tested only. Either run it against a real cluster with an authorised account or ship v1.0.0 with the NOT VERIFIED label kept in the UI and docs (it is currently).
4. **Live AI is Not verified.** No OpenAI or Ollama model was called; only controlled fixtures. Keep the UNVERIFIED label, and decide whether one live Ollama run is required before release.
5. **The strict M7 performance rule was missed (Partial).** Five consecutive production runs gave 83/115/79/71/110 ms against an 85 ms bound. The owner accepted M7 on quiet-machine evidence, but the exact acceptance command still fails on a loaded host; the release notes should say so and not claim the gate passed.
6. **CI and the container image have never run on GitHub (Not verified).** `quality.yml`, the release workflow, and Docker Hub publication are statically checked only. The first workflow run is the verification.
7. **The M1-M7 independent security review was unfinished (Partial).** FUNCTIONALITY.md carries it into M8; it must close with no open critical or high findings before release.
8. **Design tokens diverge from the design system (Partial).** `src/index.css` and [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) disagree on names and some values. Either update the stylesheet or the specification.
9. **Stale status text in [ROADMAP.md](ROADMAP.md) (Partial).** It still describes M6 and M7 as pending and says no M8 is authorized.
10. **Disabled rail buttons (Missing).** Overview, Saved Projects, and Settings are visible but disabled. Remove them or implement them; saved projects already have a dialog in the top bar.
11. **Test and tooling limits (Partial).** Accessibility coverage is Chromium only with no forced-colors handling; `raster.ts` and `download.ts` have no unit tests; the Go race detector cannot run without CGO; Linux helper binaries are executed only inside the container smoke test.
12. **Unit suite not clean on the shared working tree (Not verified).** While this audit was written, `npx vitest run` on a tree with uncommitted edits to `src/cluster/client.ts` and `src/rendering/client.ts` reported failures in the cluster, rendering, and AI client tests (`src/ai/client.test.ts` and others; 15 failed in one run, 214 in a second, so the result was unstable). The cause was not investigated. Re-run `npm test` on a clean commit before tagging v1.0.0.
13. **Accounts and a cloud project service (Missing, out of scope).** Documented as future work; not a release blocker.
