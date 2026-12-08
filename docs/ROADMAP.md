# Roadmap

This roadmap uses the original **Phase 0–8** numbering. “Implemented” describes the verified vertical slice, not production completion. The acceptance record remains conditional where browser, accessibility, responsive, and performance checks are incomplete.

## Phase 0 — Foundation and contracts

**Status: Complete**

- Vite, React, strict TypeScript, npm lockfile, ESLint, and Vitest/jsdom.
- Plain-CSS tokens, local fonts, documented module boundaries, provenance, and security rules.
- Executable core, store, and component tests replace the initial no-test foundation.

## Phase 1 — Functioning shell and basic file handling

**Status: PARTIAL (historical) — complete for the local-first scope; M2 expanded files and persistence**

- Dark/light workbench, navigation rail, searchable resource explorer, graph/editor/inspector/diagnostics regions.
- Local Monaco bundle and worker; multi-file YAML editing, source navigation, bounded imports, unsaved-change confirmation, and source download.
- Versioned projects, variants, saved layouts, revision checks, and explicit storage-failure states persist locally. Accounts and a cloud project service remain out of scope.
- Optional rendering and cluster helpers are separate explicit launchers; ordinary browser workflows need no backend.

## Phase 2 — Deployment + Service live graph milestone

**Status: Implemented and verified within the documented limits**

- Pure YAML parsing, normalization, renderer-independent graph DTOs, and source-located diagnostics.
- Declared Deployment and Service nodes; expected Deployment → ReplicaSet → Pod expansion with `inferred` edges.
- Declared Pod containers and exact same-namespace Service → Pod `selector` edges with `matchedLabels`.
- Default replica count 1, 100 expected-Pod rendering cap with warning, and no-match Service warnings.
- Zustand last-valid-on-error snapshots, 350 ms reanalysis, stale-result banner, and valid recovery.
- Resource/relationship inspection and Secret graph/inspector redaction with hostile-input regressions.
- Automated tests and manual production-preview workflows are recorded in [Acceptance](ACCEPTANCE.md).

The milestone does not fabricate observed Pods, endpoints, traffic, health, rollout status, or controller activity. It is not a claim of full production readiness.

## Phase 3 — Broader Kubernetes resource coverage

**Status: Complete within the documented registry/schema boundary**

- API-group + kind registry modules implement workload, networking, configuration, storage, security, scaling, scheduling, and infrastructure semantics, references, expansion, and explanations.
- Twenty-seven pinned v1.34.12 schemas provide lazy validation/completion. CRDs, Gateway resources, Knative, and custom resources remain editable with explicit `schema unavailable` handling rather than invented schemas.
- Seven views share one graph, with source-aware inspection and safe diagram/report/source/project exports.

Helm and Kustomize are separate Phase 4 capabilities.

## Phase 4 — Helm and Kustomize integration

**Status: Complete and accepted**

- Official in-process Helm/Kustomize SDKs render local charts, values, vendored dependencies, bases and overlays through an authenticated loopback helper.
- Bounded folder/archive ingestion, real Monaco values/patch editing, rendered variants, graph comparisons, and helper-absent behavior are implemented.
- Remote content is never downloaded; Windows ACL/reparse/Job Object controls and POSIX equivalents are tested. M6 implementation status is recorded below; it is not yet accepted.

## Phase 5 — Learning and simulation

**Status: Complete for local learning and analytical simulation**

- Twenty-seven eight-part lessons provide real Monaco examples, graphs, experiments, checks, challenges, and sanitized saved progress/exports.
- Six pure simulation families cover scaling, Pod failure, scheduling, networking, storage, and configuration errors with ordered evidence.
- Every result remains labelled **Simulated** and distinct from observed events and real controller/scheduler results; source YAML is never mutated.

## Phase 6 — Live cluster integration and desired versus actual state

**Status: Implemented; final integrated reviews and M6 acceptance pending**

- A separate opt-in cluster helper/session supports explicit kubeconfig/context selection, discovery/Get/List/Watch only, a typed resource allowlist, and no Secret resources or write/exec/log/proxy operations.
- Observed resources retain source, collection-time, UID, generation, and resourceVersion provenance. Paginated snapshots and typed watches handle bookmarks, reconnect/resume, HTTP `410` expiry, and chunked relists within explicit bounds.
- Declared/expected/observed comparison exposes `matching`, `modified`, `desired-only`, `observed-only`, `stale`, and `unknown`. Static `status`, server defaults, and stale observations do not become false current drift evidence.
- Real envtest and 16 cluster Playwright tests pass. With user approval, the reviewer created `C:\Users\Masan\.wslconfig` with `kernelCommandLine = cgroup_no_v1=all`, ran `wsl --shutdown`, and restarted Docker Desktop. Docker reports **CgroupVersion 2**; no `failCgroupV1: false` workaround was used. The main session's kind real-Pod/RBAC/watch/reconnect checks passed, including **7 observed resources**, **5 RBAC denials**, watch lifecycle and reconnect; every test cluster was deleted.

## Phase 7 — Observability and optional AI

**Status: Implemented with fixture/real-provider telemetry evidence; final integrated reviews and M6 acceptance pending**

- Startup-approved literal-loopback destinations configure real Prometheus and OpenTelemetry integrations through `KUBECANVAS_PROMETHEUS_URL` and `KUBECANVAS_OTEL_URL`. PromQL returns actual Prometheus series; real OTLP/HTTP metrics are exported through an OpenTelemetry Collector and read through its Prometheus exporter.
- Typed series retain provider/window/timestamp/value provenance. Prometheus and OpenTelemetry traffic overlays remain distinct; no-result, empty-series, missing-point, unresolved, partial, and unavailable states never imply healthy zero traffic.
- Optional AI uses environment-only `KUBECANVAS_AI_PROVIDER`, `KUBECANVAS_AI_MODEL`, and OpenAI-only `KUBECANVAS_AI_API_KEY`. OpenAI is fixed to HTTPS `https://api.openai.com:443`; Ollama is fixed to `http://127.0.0.1:11434`.
- The exact sanitized context is previewed and each request requires fresh consent. AI has no tools/actions and every answer is **NOT VERIFIED**. Four AI fixture workflows pass, but no live AI provider was called or verified.
- Durable account/cloud project services remain future enhancements, not current capabilities.

## Phase 8 — Hardening and production readiness

**Status: M7 implementation is committed through `03ee389`; final acceptance is in progress and M7 is not yet accepted.** M6 is accepted at `1c76ca9`; M7 is the final planned milestone and no M8 is authorized.

Completed hardening includes fail-closed Secret handling, bounded ingestion/helper DTOs, loopback/session controls, local assets, cancellable workers, responsive/axe browser matrices, lazy bundles, and repeated production performance checks. The approved M7 work below is ordered so the reproducible kind path and performance baseline precede new main-thread behavior, then the cloud exec-plugin boundary, CI, container, deployment, and final review.

### M7 task plan and acceptance commands

| Task | Files and contract | Acceptance commands / evidence |
| --- | --- | --- |
| **M7.1 Reproducible kind and performance baseline** | Add `scripts/kind-m6.mjs` to create the pinned v1.37.0 cluster, run `go run ./cmd/kind-check`, and always delete it; keep `test:kind:existing` for a pre-created cluster. Document `npm run test:kind` and `docs/KIND.md`. Run five unchanged 500-node production measurements and record headroom before adding main-thread work. Update `docs/M6_REVIEW_ROUND2.md` and create `docs/M7_PERFORMANCE.md`. | `npm run test:kind`; `kind get clusters` returns none; `node scripts/measure-m2.mjs --production --assert-targets --profile --output docs/m7-baseline-<n>.json` five consecutive times with every result recorded and ≤85 ms required. No assertion changes. |
| **M7.2 Production hardening and accessibility follow-ups** | Close remaining reduced-motion-specific follow-ups in `src/index.css`, `src/components/GraphCanvas.tsx`, and focused tests/E2E without claiming exhaustive coverage. Re-check Secret handling, input bounds, and loopback/session behavior across M1–M7 in `docs/SECURITY_REVIEW.md` and `docs/ACCEPTANCE.md`. | `npm test`; `npm run typecheck`; `npm run lint`; `npm run test:e2e -- --reporter=line` including reduced-motion cases; `npm run test:e2e:helper -- --reporter=line`; no new main-thread features. |
| **M7.3 Opt-in allowlisted cloud exec plugins** | Add the default-off GKE/EKS exec path in `helper/internal/cluster/{kubeconfig,exec}.go`, bounded process execution using existing Windows Job Objects and POSIX groups, strict ExecCredential refresh, and typed prepare/confirm routes in `helper/internal/clusterapp`. Add per-connection exact-command confirmation in `src/components/ClusterExplorer.tsx` and `src/cluster/{client,types}.ts`, plus fake local plugin fixtures/tests. Canonical official binary paths only; no user paths, env entries from kubeconfig, other args, `provideClusterInfo`, or interactive Always. Real GKE/EKS remain **NOT VERIFIED**. | `go test ./... -count=1`; `go vet ./...`; `npm test`; `npm run test:e2e:cluster -- --reporter=line`; fake-plugin success/expiry-refresh/hang/oversize/malformed/PATH-hijack tests with token canaries absent from logs, DTOs, browser storage, and traces. Default Exec/AuthProvider rejection remains otherwise unchanged. |
| **M7.4 CI workflow** | Add `.github/workflows/quality.yml` and `docs/CI.md`: Windows jobs run unit/typecheck/lint/build/bundle/audit, Go fmt/vet/test, envtest and every Playwright suite plus the unchanged perf assertion; Ubuntu jobs run reproducible kind and container smoke. No third-party actions or tools beyond pinned Node/Go and the already approved M6 binaries. Add `scripts/check-workflow.mjs` static validation. | `node scripts/check-workflow.mjs`; `node --check scripts/*.mjs`; locally execute every command represented in the workflow that this host supports. Do not push or claim GitHub Actions ran. |
| **M7.5 Container image and smoke test** | Add multi-stage `Dockerfile`, `.dockerignore`, `docker/entrypoint.sh`, `docs/CONTAINER.md`, and `scripts/container-smoke.mjs`. Pin base image digests, build frontend plus Go helpers, serve static app as non-root with no secrets/ports exposed beyond loopback, and document build/run/session-file handling. Start Docker only for this step and record why it was required. | `docker build -t kubecanvas:m7 .`; `node scripts/container-smoke.mjs` builds/runs the image, checks static app and helper health as non-root, and removes the container. If Docker needs user management, stop with exact evidence rather than bypassing it. |
| **M7.6 Deployment and credential paths** | Add `docs/DEPLOYMENT.md` and `docs/CLUSTER_CREDENTIALS.md` for install/run, helper/cluster setup, telemetry/AI env-only configuration, troubleshooting, ServiceAccount-token kubeconfig creation, and manual short-lived-token paste. Add a memory-only token+CA+server credential builder in `src/cluster/kubeconfig.ts`, `src/components/ClusterExplorer.tsx`, and browser tests without persisting or displaying the token after connection. | `npm test`; `npm run test:e2e:cluster -- --reporter=line`; token/file workflows in both themes with Secret canaries absent from storage, exports, and traces; `node scripts/go-dependencies.mjs --self-check`. |
| **M7.7 Final acceptance and independent review** | Update `docs/ACCEPTANCE.md`, `docs/SECURITY_REVIEW.md`, `docs/FUNCTIONALITY.md`, `docs/M7_PERFORMANCE.md`, `WORKLOG.md`, and `agent-status.local`. Run all gates and Playwright suites, reproducible kind, five production perf runs, and an independent M1–M7 security review focused on the exec-plugin path. | Full command matrix and every E2E suite passes; AI port 11434 requires the reviewer to pause Ollama if occupied. Five runs remain ≤85 ms with all numbers reported. Independent full-app review ends with no open critical/high finding and `FUNCTIONALITY.md` records no loss. Set `agent-status.local` to `WAITING` only when every requirement is met; otherwise record the exact user-required action as `BLOCKED`. |

### M7 constraints and non-goals

- Never push, expose Secret values/kubeconfigs/tokens/provider keys, or add runtime dependencies/system tools without an explicit approval and the exact reason.
- GKE/EKS are fixture-verified only and remain **NOT VERIFIED** in code, UI, CI, and deployment docs.
- Docker Desktop is started only for the steps that need it, with that reason recorded. The reviewer manages any required pause/restart.
- No claim of exhaustive accessibility, cross-browser coverage, production deployment, live AI, or cloud-provider verification is allowed.
- Preserve M1–M6 behavior and `FUNCTIONALITY.md` history; no test may be weakened, skipped, or deleted to obtain a pass.


## Enhancement audit and M2 plan

M1 is independently verified: 97 unit/component tests and 18 browser tests pass, including all adversarial requirements. The following assessment extends the existing architecture rather than replacing it. No M2 implementation has started.

### Existing implementation assessment

- React 19, strict TypeScript, Vite, Zustand, React Flow/ELK, Monaco, and `yaml` are established and working.
- `src/core/index.ts` is UI-independent and provides parsing, normalization, relationships, graph models, and redaction.
- One in-memory manifest, one store, and one graph connect the explorer, editor, inspector, and diagnostics.
- The M1 suite proves selectors, scope, per-document stale state, Secret safety, grouping, keyboard behavior, responsive layout, and accessibility.
- There is no backend, persistent project store, multi-file model, bundled schema service, worker pipeline, Helm integration, or cluster integration.
- ELK and parsing run on the main thread, and the Monaco-containing bundle is approximately 6.26 MB. These are M2 performance constraints, not reasons to replace the working stack.

### Feature gap assessment

| Capability | Current state | Existing implementation | Required enhancement | Dependencies | Milestone |
| --- | --- | --- | --- | --- | --- |
| Visual design and workspace | Implemented | Dark/light three-region workbench, explorer, graph, inspector, diagnostics | Preserve it while extending projects and file tabs | Existing CSS/components | M2 |
| Live YAML editor | Partially implemented | Monaco YAML syntax, markers, Find/Replace, debounce | Multi-file tabs, schema validation, autocomplete, formatting, lazy loading | Bundled schemas, Monaco, workers | M2 |
| Resource intelligence | Partially implemented | Deployment/Pod/Service semantics, generic nodes, scope, Lists, selectors | Registry and full kind/reference coverage | Core module split first | M2 split; M3 coverage |
| Architecture graph | Partially implemented | One graph with incremental layout, groups, minimap, keyboard | Seven layout modes, namespace/Node boundaries, filters, exports | Shared graph, export adapters | M3 |
| Helm | Missing | None | Actual official Helm rendering and visual diff | Optional Go helper and approved threat model | M5 |
| Kustomize | Missing | None | Actual official Kustomize rendering and overlay diff | Optional Go helper and approved threat model | M5 |
| Simulation | Missing | None | Pure-function scenarios with explicit Simulated labels | Real resource engine | M4 |
| Learning | Missing | Contextual resource explanations only | Eight-part lessons and saved progress | Real graph/editor, lesson content | M4 |
| Live cluster state | Missing | None | Read-only client, watches, runtime state | kind/k3d, client-go, approved design | M6 |
| Desired versus actual state | Missing | Declared/expected only | Drift-aware comparison without false defaults | Cluster integration | M6 |
| Traffic and observability | Missing | No traffic is fabricated | Real Prometheus/OpenTelemetry/Kiali data with unavailable-state handling | Telemetry providers | M6 |
| Optional AI | Missing | None | Grounded provider-independent assistant with Secret redaction | Project context and provider adapters | M6 |
| Import/export | Partially implemented | Single YAML import with unsaved confirmation; source download | Safe folders/ZIPs and diagram/report exports | Safe archive reader, serializers | M2 ingestion; M3 export |
| Project management | Partially implemented | One unsaved in-memory file | Versioned projects, variants, multiple files/tabs, saved layouts/view mode | IndexedDB and migration tests | M2 |
| Backend architecture | Missing | Browser-only core | Documented loopback helper contract now; implementation only when needed | Approved M5 threat model | M2 contract; M5 helper |
| Security | Implemented for current boundary | Redaction, input limits, safe imports, no source persistence | Secret opt-in persistence, safe ZIPs, separate security review | Versioned storage, archive validation | M2 and M7 |
| Performance and reliability | Implemented but requiring improvement | Incremental graph layout, debounce, cancellation of stale layouts | Cancellable parser/layout workers and measured bundle/latency targets | Web Workers, code splitting | M2 |
| Testing | Implemented for M1 | 97 Vitest and 18 Playwright tests | Preserve all tests and add project/schema/worker/ZIP coverage | Existing Vitest/Playwright/axe | Every milestone |
| Product scenarios A–C | Implemented | Deployment/replicas, multi-container Pods, Service selectors | Preserve with new projects | Existing engine | M2 regression |
| Product scenarios D–G | Missing | No Helm, live cluster, or guided break/fix lesson | Real Helm, read-only cluster, and learning workflows | M4–M6 | M4–M6 |
| Additional capabilities from enhance_prompt section 9 | None listed | Nothing extra invented | No extra scope | None | N/A |

### Integration architecture

```text
Native IndexedDB repository
  ↕ versioned projects/files/layouts/migrations
Workspace store — one project, one resource graph
  ↕
Safe folder/ZIP ingestion → multi-file model → schema/parser worker → relationship graph → ELK worker → existing views
```

- Keep one store and one graph. Persistence is an adapter, not a second source of truth.
- Keep the existing public core API while splitting parser, model, relationships, graph, and redaction into focused modules.
- Keep Secret source out of IndexedDB by default. An explicit opt-in is required before storing raw Secret values, and the UI explains that IndexedDB is not secure credential storage.
- Move expensive parsing/layout into cancellable Web Workers. UI state commits only the newest job result.
- Use bundled versioned schemas only; validation and autocomplete never require network access.
- Document the M5 helper API now, but build no backend before it is needed.

### Dependency assessment

| Choice | Recommendation | Alternatives and cost |
| --- | --- | --- |
| IndexedDB (native browser API) | **Preferred** for projects and migrations: no dependency, no bundle cost, and direct control over schema versions. | Dexie is a credible convenience wrapper but adds dependency surface and another abstraction. Revisit only if native repository code becomes difficult to maintain. |
| `fflate` for ZIP ingestion | **Candidate only when ZIP work starts**: MIT, maintained, and its npm description advertises an 8 kB package. | JSZip is larger and licensed MIT OR GPL-3.0-or-later. Measure actual tree-shaken cost and extraction behavior before choosing; safe limits are mandatory either way. |
| `ajv` for bundled JSON-schema validation | **Candidate for the schema task**: MIT and established for actual schema semantics. | Hand-written checks would not satisfy full-schema validation. Measure validator/schema bundle cost and lazy-load it; do not add it for basic structural checks already present. |
| Existing `yaml`, Monaco, React Flow, and browser Web Workers | **Reuse**; no new dependency is justified for these capabilities. | Do not add a second YAML parser, graph engine, or worker wrapper without measured evidence. |

No dependency is installed by this plan. Every candidate requires a one-line justification and an actual bundle measurement at implementation time.

### Approved M2 task sequence and acceptance checks

The user approved M2 on 2026-12-03 with the order and constraints below. Every behavior change requires a failing test first. The original 97 unit/component and 18 browser tests are a minimum, never a target to reduce; no test may be mocked, weakened, skipped, or deleted to obtain a pass.

1. **Baseline inventory and measurements**
   - Record current bundle and 500-node analysis/main-thread metrics, including machine, browser, and measurement method.
   - Acceptance: reproducible baseline evidence is committed, and at least all 97 unit/component plus 18 browser tests still pass.

2. **Core module split with API compatibility** (plan task 5)
   - Split parser, model, relationships, graph, and redaction behind the existing public API before settling the saved project format. Do not move React dependencies into core.
   - Acceptance: every existing import and test remains valid, and `src/core` contains no React, Zustand, Monaco, or React Flow imports.

3. **Multi-file model and editor tabs** (plan task 3)
   - Add versioned files, dirty states, tabs, and cross-file relationships while preserving per-document stale behavior.
   - Resource identity is exactly API group + kind + namespace + name. API version and file path are source metadata, not identity. A duplicate in one variant, including across files, produces a located diagnostic naming both source locations; different variants may declare the same resource.
   - Acceptance: Deployment and Service in separate files connect correctly; editing one file updates the graph without reviving stale documents; duplicate and variant tests prove the identity rules.

4. **Versioned IndexedDB project repository** (plan task 2)
   - Add create, rename, import, reopen, delete, autosave, variants, saved layouts, and selected view mode only after the multi-file model is settled.
   - Without Secret-persistence opt-in, mark Secret-containing files and their project clearly **not saved**, retain leave-page warnings, and continue saving every other file. Detect Secrets directly, in Lists, and in embedded annotations. Unparseable content that may contain a Secret is treated as Secret-containing. Revoking opt-in deletes stored Secret source.
   - Handle quota errors, blocked upgrades, unavailable IndexedDB, and the same project open in two tabs. Revisions/conflict detection must never silently overwrite newer data.
   - Acceptance: reload/migration and failure-injection tests preserve data and prove every operation in E2E; all Secret states, opt-in revocation, storage failures, and competing-tab behavior are covered.

5. **Safe folder and ZIP ingestion** (plan task 4)
   - Use approved `fflate`, recording its measured bundle cost and MIT licence when added. Any other runtime dependency requires user approval.
   - Enforce traversal, entry-count, individual/total-size, nesting, and compression-ratio limits **while decompressing**. Never trust archive-declared sizes. Preserve originals.
   - Acceptance: malicious traversal, oversized entries, excessive entry counts, and actual streamed zip bombs are rejected with located diagnostics; valid folders and archives open.

6. **Offline schema validation and editing**
   - Bundle a pinned Kubernetes schema version and add validation, autocomplete, and formatting. Approved `ajv` may be used after recording measured bundle cost and MIT licence; no other runtime dependency may be added without approval.
   - Unknown custom resources must remain valid and editable with an informational **schema unavailable** result, never a blocking validation error.
   - Acceptance: schema errors, completion, and formatting work with network disabled and across supported resource kinds; no runtime schema download occurs.

7. **Cancellable incremental parser and layout workers**
   - Move analysis and ELK into Web Workers, commit only the newest result, and preserve positions/viewport.
   - Acceptance: stale jobs cannot overwrite newer edits; at 500 rendered nodes analysis is under 200 ms and no main-thread task exceeds 100 ms. Record machine, browser, method, and before/after results. If a target is missed, report the actual number without changing the target or test.

8. **Monaco and bundle optimization**
   - Lazy-load only the YAML editor assets required by KubeCanvas.
   - Acceptance: initial non-Monaco JavaScript is under 350 KB gzip, the editor still works offline, and production before/after sizes are measured and recorded.

9. **Backend boundary contract (documentation only)**
   - Define the future helper's loopback, origin check, session token, argument allowlist, timeout, cancellation, and isolation contract.
   - Acceptance: `docs/ARCHITECTURE.md` contains the contract and threat model; no helper is built before M5 and no cluster capability is claimed.

10. **Final regression, independent security review, accessibility, and documentation gates**
    - Update supported resources, API, functionality inventory, acceptance evidence, and migration notes. A separate security review of persistence and ZIP import is required before M2 can finish.
    - Acceptance: `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, `npm run test:e2e`, and axe all pass; at least the original 97 + 18 tests remain; no entry in `docs/FUNCTIONALITY.md` is lost.

### Migration and compatibility risks

- **Secret persistence:** default-deny raw source for Secret-containing files without silently losing work. The in-memory file remains editable, file/project not-saved states and leave-page warnings stay visible, and other files still save. Lists and embedded annotation manifests count; conservatively classify unparseable suspects. Opt-in is explicit and informed; revocation deletes stored copies. IndexedDB is not secure credential storage.
- **Schema migrations:** version saved data, write forward migrations with fixtures, and keep a readable backup before migration. Never silently discard projects or layouts.
- **Cross-file identity:** use only API group, kind, namespace, and name. Keep path/document as source metadata; diagnose same-variant duplicates at both locations and permit identical identities in different variants.
- **Storage concurrency and failures:** surface quota, blocked upgrade, and unavailable-database states. Use revisions or equivalent conflict detection so two tabs cannot silently overwrite newer data.
- **Archive safety:** enforce actual output limits during streaming decompression, not only from ZIP metadata.
- **Schema availability:** unknown custom resources are not errors and never block editing or graphing.
- **Worker races:** sequence and cancel jobs so an old parser/layout result cannot replace newer source state.
- **API compatibility:** split the core only behind its existing public API; no UI-owned parsing or relationship logic is allowed to migrate into core.
- **Performance evidence:** record environment and method; preserve targets and tests even when real measurements miss them.
- **Bundle regressions:** compare initial and lazy chunks rather than claiming a target from dependency size alone.
- **No-loss verification:** recheck `docs/FUNCTIONALITY.md` at the end of M2 and report every added, corrected, or removed behavior explicitly.

### Execution status

**M2 is complete with one measured limitation.** All ten tasks are committed, all original functionality remains, and independent security review ends with no critical/high findings. Final gates pass: 149 unit/component tests, 46 browser tests, typecheck, lint, build, axe, and the 350 KB bundle budget (212,825 gzip bytes). Worker analysis passes at 84 ms median / 109.3 ms maximum. The separate main-thread target is missed: 8 tasks over 100 ms, longest 665 ms, recorded in `docs/ACCEPTANCE.md` and `docs/M2_PERFORMANCE.md` without changing the test or target. No M3 implementation has started.

### Approved M3 task sequence and acceptance checks

1. **Kind registry and schema expansion**
   - Add one module per kind for summary, references, expansion, diagnostics, and explanation, keyed by API group + kind. Expand bundled schemas lazily with per-kind bundle/provenance evidence.
   - Acceptance: registry contract tests, no M1/M2 regressions, unknown custom resources still work with `schema unavailable`.

2. **Complete resource and reference semantics**
   - Cover prompt.md 8.1/8.3: StatefulSet ordinals and volumeClaimTemplates, DaemonSet without invented Pod counts, Job/CronJob, init/native sidecars, EndpointSlice, quotas/limits/security contexts, affinity/taints, CRDs, and custom resources.
   - Acceptance: positive, missing-target, and wrong-namespace fixtures per applicable kind. Missing targets say exactly `not found in this project`; optional/built-in references remain distinct.

3. **Seven views of one graph**
   - Implement Application architecture, Network flow, Workload hierarchy, Cluster infrastructure, Storage architecture, Security relationships, and Namespace view without creating separate data models. Add namespace/Node boundaries, grouping, expand/collapse, filters, search, and relationship highlighting.
   - Acceptance: every mode uses the same IDs/edges and preserves manual positions when switching modes; E2E covers every mode in both themes.

4. **Applicable inspector tabs and explanations**
   - Complete section 6 behavior using registry metadata, showing only tabs relevant to the selected kind and retaining source/relationship explanations.
   - Acceptance: kind-specific inspector tests, roving keyboard tabs, and axe at all existing width/theme combinations.

5. **Safe export workflows**
   - Export SVG, PNG, and PDF with title/legend plus inventory, relationships, YAML, and project configuration. Reports and diagrams never include Secret values; source/project exports with Secrets require explicit confirmation.
   - Acceptance: exported-file fixtures prove redaction, metadata, and confirmation behavior with no fabricated relationships.

6. **Rendering and incremental-update follow-up**
   - Profile production React rendering and introduce measured incremental graph updates/grouping where they reduce the remaining long tasks without changing the <200 ms / 100 ms targets or stale/duplicate semantics.
   - Acceptance: before/after production measurements record machine/browser/method; any miss is reported with real numbers.

### M3 execution status

All six M3 implementation tasks are committed locally. Seven views and applicable inspector tabs have themed browser/axe coverage; real exported files and independent export security review pass with no critical/high findings. The unchanged production benchmark passes with 0 tasks over 100 ms. Exact final gates and limitations are recorded in `docs/ACCEPTANCE.md` and `WORKLOG.md`. No M4 implementation is authorized by this status.

### Approved M4 plan — complete learning and analytical simulation scope

1. **Simulation model and provenance**
   - Add a pure scenario overlay beside the declared/expected graph, with explicit `simulated` provenance, source evidence, reset, and no mutation of original YAML or observed-state claims.
   - Acceptance: unit fixtures prove declared/expected graphs remain unchanged and exports/diagnostics cannot present simulated outcomes as observed events.

2. **Scaling, Pod-failure, and configuration-error scenarios**
   - Explain replica changes, expected container instances, selector effects, endpoint eligibility, and replacement behavior using the existing workload/reference engine. Cover wrong selectors, missing ConfigMaps/Secrets and named keys, invalid container ports/targetPorts, wrong namespaces, missing PVCs/StorageClasses/volume references, incorrect Service targets, image-pull uncertainty, and missing/insufficient resource-request information.
   - Acceptance: scaling/failure and every listed error family has a pure-function fixture distinguishing expected reconciliation from unknown live readiness/image pulls; scenario G breaks and repairs a real selector through guided lesson steps.

3. **Scheduling, network, and storage consequence evaluators**
   - Explain candidate-node blockers, request paths, ports/backends, PVC binding, access modes, and topology constraints from available fields, with explicit unknown availability states.
   - Acceptance: positive, blocked, and insufficient-information fixtures preserve `not found in this project` and never invent exact scheduling, traffic, binding, or resource-availability outcomes.

4. **Complete interactive Learning Lab curriculum**
   - First finish Deployments/replicas, Services/selectors (including guided scenario G), and ConfigMaps/Secrets end to end with saved progress. Then complete every other beginner, intermediate, and advanced module in prompt.md section 13: 27 modules total. Every module has concept, editable YAML, live graph, resource explanations, execution flow, experiment, knowledge check, and practical challenge.
   - Acceptance: contract tests cover every module's real manifest and all eight parts; the first three complete real-Monaco/graph flows in both themes with saved progress; all remaining modules are usable rather than text placeholders. Advanced lessons use explicit simulations for mesh, GitOps, and multi-cluster behavior; observed extensions are not substitutes for these complete local lessons.

5. **Local learning progress and resume/reset**
   - Persist lesson completion, answers, and challenge state locally without storing Secret source in progress records; provide per-module and global reset.
   - Acceptance: reload/resume/reset E2E, no-loss migration, accessibility, and no Secret fixture values in progress or exported learning reports.

6. **M4 integration gates and review**
   - Preserve all M1–M3 behavior, run unit/typecheck/lint/build/bundle/E2E/axe and production performance gates, and independently review simulation provenance and progress/export safety.
   - Acceptance: unchanged <200 ms analysis and zero >100 ms main-thread task targets, or an explicitly reported measured miss without changing assertions. No new runtime dependency is added without asking first.

M4 is approved; M5 is not approved. The complete section 12 scenario set and graph-diff summaries are included. All 27 modules can complete all eight parts locally: GitOps compares desired snapshots, service-mesh lessons use labelled canary simulations, and multi-cluster lessons compose isolated simulated contexts. No whole module or required lesson part is deferred. Real Helm/Kustomize rendering remains M5; observed cluster state, real traffic/telemetry, live GitOps drift, real multi-cluster connectivity, and AI remain M6. If implementation exposes another genuinely dependent step, mark it `Requires M5/M6` in the UI and report rather than fabricating the capability.

### M4 execution status

M4 is complete locally. The 27-module catalog, first three eight-part lessons, scenario G, all six simulation families, real field-level change summaries, saved progress, learning export, and both lab workspaces are implemented. The independent M3 carry-over review closed its two high findings. The independent M4 review ended with no critical/high/medium findings remaining; all medium correctness findings and the final PodGroup selector-threshold case have regressions. Exact final gates are in `docs/ACCEPTANCE.md` and `WORKLOG.md`; production evidence is in `docs/M4_PERFORMANCE.md`. No runtime dependency was added and nothing was pushed.

### M5 execution status

**Historical M5 completion record:** M5 is complete and accepted with official SDKs, bounded ingestion, a lazy Helm Explorer, real graph diffs, and an isolated authenticated worker. Independent browser/helper reviews closed all critical/high/medium findings. Native Go tests/vet/gofmt/tidy and Linux compilation pass; race execution is unavailable because this host has CGO disabled and no C compiler. Helper-enabled E2E passed 10/10 and helper-free E2E passed 80/80. Production assertions pass on rerun with 0 tasks over 100 ms and a 244,716-byte initial gzip entry; an immediately preceding 102 ms miss is retained in the evidence. At that milestone boundary, M6 remained design-only in `docs/M6_DESIGN.md`.

### M6 execution status — accepted at `1c76ca9`

- The separate opt-in cluster helper/session, read-only observed snapshots, resumable watches, six-state drift, real Prometheus/OTLP telemetry, and consented OpenAI/Ollama AI are implemented. Cluster access remains discovery/Get/List/Watch only with no Secret resources; AI has no tools and remains **NOT VERIFIED**.
- Independent acceptance reported **57 files / 873 unit tests**, **81 original helper-free browser**, **10 M5 helper**, **16 cluster**, **4 telemetry**, and **5 AI** tests passed. Full Go fmt/vet/test verification and Linux compile checks passed. Production build/typecheck/lint/bundle passed at **244,863 initial gzip bytes** with audit 0. Kind creation plus `npm run test:kind` completed all eight PASS lines and left zero clusters. Five production longest tasks were **59/62/64/84/82 ms**, maximum **84 ms**; an earlier loaded run measured **89 ms** and is retained rather than hidden.
- Both final integrated reviews approved with no remaining critical, high, or other findings. No live AI provider was called or verified. AI evidence includes the pre-reboot 4/4 result at `d3e0c5e`, the independently approved label fix `d6fd483`, and subsequent route/unit/full-suite proof; the reviewer reran AI with Ollama paused by approval and then restarted it.
- With user approval, the reviewer created `C:\Users\Masan\.wslconfig` with `kernelCommandLine = cgroup_no_v1=all`, ran `wsl --shutdown`, and restarted Docker Desktop. Docker reports **CgroupVersion 2**; no `failCgroupV1: false` workaround was used. Kind real-Pod/RBAC/watch/reconnect checks passed, including **7 observed resources**, **5 RBAC denials**, watch lifecycle and reconnect; every test cluster was deleted. Credential-bearing M6 Playwright suites use `trace: 'off'`.

**M7 is approved and its implementation is committed; final acceptance remains in progress. No M8 is authorized.**
