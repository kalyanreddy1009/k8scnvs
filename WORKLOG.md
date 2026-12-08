# Worklog

## Scope

KubeCanvas was built from the master product prompt in the user conversation. This log records the delivered vertical slice, decisions, verification, and remaining gaps; it does not reproduce that prompt or imply the complete eight-phase product is finished.

Deliverable: a local-first application where a developer or learner can edit a Deployment and Service and understand the resulting declared/expected architecture without a cluster.

## Environment

| Fact | Observed value |
| --- | --- |
| Working directory | `C:\Users\Masan\Downloads\k8s` |
| Initial workspace | Empty; no existing files or Git repository |
| Platform | Windows x64 |
| Node / npm | `v26.13.1` / `11.20.0` |
| Git | `2.56.1.windows.1`, but no repository was initialized and no commits were made |
| Optional tools | Go, Helm, Kustomize, kubectl, and Docker not found |
| Registry | npm reachable; clean `npm ci` completed after stopping the preview's Windows file lock |

## Architecture decisions

1. Use Vite, React, strict TypeScript, plain semantic CSS, and npm for the available environment.
2. Keep YAML parsing, normalization, relationships, graph DTOs, and redaction in a pure TypeScript core with no React/renderer imports.
3. Defer an optional Go helper until actual Helm/Kustomize/kubeconfig work begins. Do not make missing tools block the local-first product.
4. Distinguish declared configuration, expected behavior, and observed state in data and UI. No observed data is emitted in this slice.
5. Keep current editor source separate from the last valid analysis. Invalid input never clears the displayed valid graph.
6. Bundle Monaco, its worker, Geist, and JetBrains Mono locally. Only theme preference is persisted; manifest source is not persisted.
7. Redact Secret values at the graph boundary rather than relying on each view to remember redaction.
8. Use a selection-only inspector and graph-header controls so empty chrome and overlays do not obscure the architecture.
9. Prefer the smallest working vertical slice over placeholder Learning, Simulation, Helm, Cluster, and AI modules. Those destinations are disabled honestly.
10. Record known shortcuts in code: 100 expected-Pod cap, full single-file recomputation, and the Vite 8 Monaco worker-resolution workaround.

## Task and agent ledger

| Work | Result |
| --- | --- |
| Foundation scaffold and Phase 0 docs | Completed and independently rerun by the main session. |
| Design system and acceptance structure | Completed; graph semantics/layout drift corrected. |
| Pure core and initial 25 tests | Completed, then expanded through security corrections to 32 tests. |
| Workbench UI/store | Two provider HTTP 429 interruptions occurred. Partial files were preserved; the main session completed integration, compatibility fixes, layout, and browser verification. |
| Independent core review | Initial broad review attempts hit HTTP 429. A bounded Explore review succeeded and found concrete Secret issues. |
| Secret corrections | Graph raw redaction and non-mapping fail-closed handling fixed; a second review found a `__proto__` inherited-property bypass, which was reproduced and fixed with prototype-free clones. Final bounded review marked it closed. |
| Inspector/diagnostics tests | Completed: 5 focused component tests. |
| Final integration review | A final additional reviewer hit HTTP 429. No successful final independent review is claimed; the main session read the implementation and executed the full/browser checks. |
| Documentation | A broad documentation worker completed README/roadmap/support/API before being stopped. The main session completed acceptance, architecture, design, worklog, and corrected Phase 5–7 numbering. |

## Verification ledger

### Clean setup and dependency security

```text
npm ci
added 258 packages, and audited 259 packages in 28s
found 0 vulnerabilities
```

`npm audit --omit=dev` also printed `found 0 vulnerabilities`.

### Automated tests

Final command: `npm test`.

```text
Test Files  4 passed (4)
Tests       40 passed (40)
```

- 32 core parser/graph/Secret tests.
- 3 store valid/invalid/recovery tests.
- 5 rendered Inspector/Diagnostics tests.

### Static checks and build

The following all exited 0 after the final code changes:

```text
npm run typecheck
npm run lint
npm run build -- --logLevel error
```

A full non-suppressed build also succeeded earlier. It reported a large main JavaScript chunk of approximately 6.26 MB (1.72 MB gzip), which remains an optimization item.

### Core smoke benchmark

A direct 100-replica analysis produced:

```json
{"valid":true,"nodes":103,"edges":201,"elapsedMs":8.03}
```

This measures only core analysis on this machine, not ELK or browser rendering.

### Production-browser checks

Verified against `npm run preview -- --host 127.0.0.1 --port 4173`:

- Initial default: 6 graph nodes and 7 relationships; every expected Pod has two visible containers.
- Service inspector source line 46; expected-Pod parent Deployment source line 2.
- Selector edge: type, source/target, matched `app=storefront`, and static no-observed-state explanation.
- Direct Monaco Find + keyboard edit from 3 to 5 replicas: 8 nodes, 5 expected Pods, 11 relationships.
- Selector mismatch: no selector edges and a located `{app=missing}` warning.
- Invalid YAML: exact prior graph counts/nodes/edges retained, stale banner and located error visible.
- Recovery: 4 Pods and 9 relationships with banner/errors cleared.
- Hostile `__proto__` Secret: neither fake inherited value appeared in the inspector; no workspace error.
- Unsaved import: dismiss preserved the edited 5-replica source; accept imported the new file and updated its project title.
- Graph: wheel zoom, direct node drag, fit, Ctrl-key two-node multi-select, and a working minimap whose six nodes were all measured inside its container.
- Final fit: all six initial nodes inside the graph with no legend/minimap collisions.
- Dark and light production screenshots reviewed and saved under `docs/`.
- Final network check: no external runtime requests and no failed local requests; local Monaco worker and fonts observed.
- Final console check: no application errors.

### Security reproduction

Before the final correction, the hostile YAML shape below returned inherited plaintext while JSON serialization hid it:

```yaml
apiVersion: v1
kind: Secret
metadata:
  name: credentials
data:
  __proto__:
    password: highly-sensitive-value
```

After prototype-free cloning, direct property access was undefined, `__proto__` was an own redacted key, the clone prototype was null, and whole-graph serialization contained no fixture value. The final bounded reviewer reported **CLOSED** with no remaining critical/high issue in its reviewed paths.

## Known gaps and risks

- Acceptance is conditional: no full acceptance-matrix or production-readiness claim.
- Monaco undo/redo was not reliably verified.
- Empty-canvas pointer pan and minimap viewport interaction were not verified.
- Reduced-motion and complete keyboard/focus audits are unfinished.
- Only the 1000×700 viewport was tested; no full responsive or cross-browser matrix exists.
- Browser acceptance was manual; no automated browser/E2E suite exists.
- Single in-memory file; no multi-file/persistent project system or backend.
- Structural validation only; no complete Kubernetes schema validation/autocomplete.
- Generic resource rendering is not semantic support for every kind.
- Full analysis/layout runs on content changes; incremental graph patches are not implemented.
- ELK runs on the main thread and large-graph rendering is unprofiled.
- The main editor bundle is large and not optimized.
- Normalized source raw remains in memory; editor/source export can contain user-supplied Secret values. Redaction must be reviewed for every future export, AI, and telemetry path.

## M1 correctness and safety — completed

M1 is complete. It was implemented in small commits after baseline `f7d4600`, with failing reproductions before each fix. No M2 work was started.

| Item | Status | Test or evidence |
| --- | --- | --- |
| 1. Comprehensive Secret redaction | Done | `src/core/m1.test.ts` M1.1 annotations, nested Lists, parser error text; `src/components/Inspector.m1.test.tsx` rendered YAML. Serialized graph and all diagnostics exclude fixture values. |
| 2. Non-string labels/selectors | Done | M1.2 rejects non-string Service selector and workload matchLabels values with source paths; the version 1 versus "2" selector regression creates no edge. |
| 3. Workload selectors | Done | M1.3 covers missing/mismatched selectors, In, NotIn, Exists, DoesNotExist, invalid operators/values, and all four mismatch semantics. |
| 4. Selectorless, ExternalName, scaled-to-zero | Done | M1.4 verifies EndpointSlice/CNAME explanations, no false no-match warning, and a distinct scaled-to-zero explanation. |
| 5. Knative Service | Done | M1.5 proves `serving.knative.dev/v1` never enters core `v1` Service logic. |
| 6. Lists, null replicas, generateName | Done | M1.6 expands items with document/item locations, defaults null replicas, and marks generated placeholder identities. |
| 7. Merge keys and YAML interoperability | Done | M1.7 proves merge-derived selectors and warns only for unquoted yes/no/on/off. `docs/ARCHITECTURE.md` documents YAML 1.1/1.2 differences. |
| 8. Group+kind scope | Done | M1.8 covers all requested cluster-scoped kinds, same-kind other-group rejection, and unknown CR scope. |
| 9. targetPort validation | Done | M1.9 covers informational numeric mismatch, invalid numeric definition, unresolved named port, and valid named port. |
| 10. Per-document failure isolation | Done | M1.10 and `src/store/workspace.test.ts` prove current good documents and stale previous versions coexist correctly; single-invalid documents remain empty. |
| 11. Import isolation | Done | `src/store/m1.test.ts` immediate clearing and E2E `never shows the previous project after a bad import` in both themes. |
| 12. Global cap and expandable groups | Done | `src/core/m1-graph.test.ts` enforces 500 expected nodes including members; advanced E2E expands 26 Pods. |
| 13. Positions, viewport, incremental layout | Done | `src/components/graphUtils.test.ts` and advanced E2E verify dragged positions/viewport survive edits and only new nodes are laid out. |
| 14. Keyboard and ARIA tabs | Done | `src/components/Inspector.tabs.m1.test.tsx`, `src/App.m1.test.tsx`, and E2E keyboard inspection prove Enter/Space, Escape/focus restore, and roving tabs. |
| 15. Accessible names, drawer, resize fit | Done | App drawer test and E2E 375px drawer plus advanced resize-fit check. Import/Download names pass axe at every width. |
| 16. Contrast and preferences | Done | `src/styles/contrast.test.ts` measures muted/comment/line-number colors; `prefers-contrast: more` exists; axe passes all six width/theme combinations. |
| 17. Labels, ordering, legend | Done | `src/components/graphUtils.test.ts` and advanced E2E prove numeric Pod order, no label overlap, and inferred + selector legend entries. |
| 18. Unsaved-change warning | Done | `src/App.m1.test.tsx` M1.18 verifies `beforeunload` prevention and listener cleanup. |
| 19. Playwright and axe | Done | 18 tests: all required workflows, 375/768/1280 widths in both themes, and advanced group/layout checks. |
| 20. Phase 1 documentation | Done | `src/docs/roadmap.test.ts` requires `PARTIAL`; `docs/ROADMAP.md` matches it. |

### M1 final verification

```text
npm test
Test Files  13 passed (13)
Tests       97 passed (97)

npm run typecheck
tsc -b --pretty false
(exit 0)

npm run lint
eslint .
(exit 0)

npm run build -- --logLevel error
tsc -b && vite build --logLevel error
(exit 0)

npm run test:e2e
Running 18 tests using 1 worker
18 passed (1.3m)
```

The Playwright run includes 12 workflow tests, six responsive + axe tests at 375/768/1280 in dark/light themes, and two advanced graph tests in dark/light themes. `npm ci` and the Playwright dependency installation both reported zero vulnerabilities.

## M2 execution

### Task 1 — baseline inventory and measurements: done

- Added `scripts/measure-m2.mjs`, a reproducible real-Chromium benchmark for 500 rendered Pods, browser analysis, long tasks, and production gzip sizes. It asserts graph size and absence of page errors.
- Recorded full evidence in `docs/m2-baseline.json` and `docs/M2_PERFORMANCE.md`, including machine, browser, and method.
- Environment: Windows 10.0.26300 x64, Intel i7-8750H, 12 logical CPUs, 15.9 GiB RAM, Node v26.13.1, Chromium 159.0.8154.6.
- Initial JavaScript: 6,280,893 bytes / 1,702,160 gzip bytes. All emitted JavaScript: 16,404,883 bytes / 4,041,262 gzip bytes.
- Seven analysis runs: median 46.5 ms, p95/max 72.3 ms; analysis longest task 184 ms. Import/layout: 1,714 ms wall time, 498 ms longest task. Five measured tasks exceeded 100 ms. Targets were not changed.
- Verification: `npm test` — 13 files, 97 tests passed; `npm run typecheck` — exit 0; `npm run lint` — exit 0; `npm run build` — exit 0; `npm run test:e2e` — 18 tests passed, including all six axe-responsive combinations.

### Task 2 — core module split: done

- Preserved `src/core/index.ts` as the public barrel and moved implementation to `model.ts`, `parser.ts`, `relationships.ts`, `graph.ts`, `redaction.ts`, and `analysis.ts` without changing behavior or consumer imports.
- Verified no React, Zustand, Monaco, or React Flow imports exist anywhere in `src/core`.
- Updated `docs/ARCHITECTURE.md` with the actual module boundaries.
- Verification: `npm test` — 13 files, 97 tests passed; `npm run typecheck` — exit 0; `npm run lint` — exit 0; `npm run build -- --logLevel error` — exit 0; `npm run test:e2e` — 18 tests passed.

### Task 3 — multi-file model and editor tabs: done

- Added `analyzeManifestSet` for one variant-wide graph with cross-file selectors, file+document stale tracking, and source-aware navigation. Single-file `analyzeManifest` remains as a compatibility wrapper.
- Resource identity is now API group + kind + namespace + name; API version and path are excluded. Same-variant cross-file duplicates produce located errors naming both files/lines; separate variant analyses permit the same identity.
- Added versioned `WorkspaceFile` records, per-file revision/saved source, project-wide dirty tracking, accessible editor tabs, project file selection, and per-file Monaco markers.
- Full graph layout now keys off import/reset sequence, so tab switches preserve positions and viewport.
- Failing-first evidence: 6 core + 3 store tests failed because multi-file analysis/actions were absent and IDs included API version; 2 Playwright tests failed because New YAML file was absent. All now pass without removing original coverage.
- Verification: `npm test` — 15 files, 106 tests passed; typecheck/lint/build — exit 0; `npm run test:e2e` — 20 tests passed, including multi-file axe. The original inspector keyboard test now uses an exact YAML tab locator to disambiguate file tabs; its assertions are unchanged.

### Task 4 — versioned project persistence: done

- Added conservative Secret classification for direct resources, Lists, embedded annotation manifests, and unparseable suspects. Storage reclassifies at the trust boundary; default-deny omits Secret source while other files persist. Revocation deletes stored Secret source across variants.
- Added native IndexedDB schema version 2, readable version 1 migration backups, revision-checked transactions, and explicit unavailable/quota/blocked/conflict errors. No persistence dependency was added.
- Added create, rename, import, reopen, delete, autosave, variants, saved layouts, and current design view mode. Project/file Not saved states, no-loss switch confirmations, and leave-page warnings preserve blocked work; successful safe saves clear warnings.
- Added real project management UI and saved-position restoration. Unchanged restored layouts and workspace revision 0 do not autosave, preventing tab-open revision races. Competing writes reject stale revisions rather than overwriting.
- Failing-first evidence included 7 Secret tests, 3 store tests, 6 real IndexedDB tests, and 6 workflow tests. Browser reproductions caught and fixed fresh-database upgrades, hydration layout reset, unchanged-layout revision races, safe-save warning cleanup, accessible project naming, and silent project-switch loss.
- Verification: `npm test` — 17 files, 116 tests passed; typecheck/lint/build — exit 0; `npm run test:e2e` — 32 tests passed, including all original axe matrices and persistence workflows.

### Task 5 — safe folder and ZIP ingestion: done

- Added approved `fflate@0.8.3` only. MIT licence and production cost are recorded in `docs/DEPENDENCIES.md`: lazy `archives` chunk 9,936 raw / 4,471 gzip bytes, not in the initial entry. Full measurements are in `docs/m2-task5.json`.
- Added streamed `Unzip` ingestion with limits enforced during decompression against actual input/output: 200 entries, 1 MiB per file, 8 MiB total, 200:1 ratio, 10 path segments, and 10 MiB compressed input. Archive-declared sizes are never read.
- Added traversal/absolute/drive/duplicate/UTF-8 checks, non-YAML skipping without decompression, exact relative-path/source preservation, and real folder import. Failures leave the existing graph unchanged.
- Added store `importFiles` and lazy TopBar folder/ZIP controls. Updated every YAML file-input caller to the explicit YAML label after the new inputs exposed ambiguous selectors.
- Failing-first evidence: 11 ingestion tests initially had no reader; store import and 4 browser tests initially had no action/control. Random-data size and actual zip-bomb fixtures pass.
- `npm audit` reports two moderate advisories in Monaco's existing dompurify dependency; no breaking forced downgrade was applied. Details are in `docs/DEPENDENCIES.md`.
- Verification: `npm test` — 18 files, 128 tests passed; typecheck/lint/build — exit 0; `npm run test:e2e` — 36 tests passed, including valid/malicious ingestion and all original axe checks.

### Task 6 — offline schema validation and editing: done

- Added approved `ajv@8.20.0` and bundled real Kubernetes v1.34.12 standalone-strict Pod, Service, and Deployment schemas, pinned to upstream commit `e62c03bd5a52fd34ff6ac28d083e2a300e0ae7c1` with Apache-2.0 licence and `src/schema/README.md` provenance.
- Added located strict-schema diagnostics, List item validation, schema-driven Monaco completion, and YAML formatting. Unknown custom resources and Knative return informational `schema unavailable` without blocking core analysis. Diagnostics never include resource values.
- Added sequenced lazy schema loading, import clearing, Monaco markers, and DiagnosticsPanel integration without changing core graph validity or stale behavior. Explicit Ajv date-time/int32/int64 formats avoid unknown-format warnings.
- Measured lazy costs in `docs/DEPENDENCIES.md` and `docs/m2-task6.json`: Ajv/schema logic 123,125 raw / 36,945 gzip; Deployment 332,631 / 50,283; Pod 367,247 / 54,185; Service 33,873 / 9,157. None is initial-entry code.
- Failing-first evidence: 8 schema tests and 2 store tests initially had no implementation/state. Browser tests exercise real Monaco commands, offline validation/completion/formatting, and unknown resources with zero external HTTP(S) requests.
- Verification: `npm test` — 20 files, 138 tests passed; typecheck/lint/build — exit 0; `npm run test:e2e` — 38 tests passed, including all original checks and both schema workflows.

### Task 7 — cancellable workers and performance evidence: done, with measured limitation

- Added `AnalysisWorkerClient` and `analysis.worker.ts` for core + schema analysis. Superseded active jobs reject and terminate; idle workers are reused, imports invalidate results, and only the newest sequence commits. Added safe main-thread fallback for unavailable/offline workers.
- Added `layout.worker.ts`, shared ELK engine, and cancellable layout jobs. Existing saved/current positions and viewport behavior are preserved; layout failures have a safe fallback. Real rapid-replacement E2E proves the latest 1-Pod source wins over obsolete 500-Pod work.
- Added `--assert-targets` and worker round trips to `scripts/measure-m2.mjs`; targets and 500-node workload are unchanged. Failing-before evidence recorded 5 tasks over 100 ms.
- Final actual results in `docs/M2_PERFORMANCE.md` and `docs/m2-task7-after.json`: direct core median/max 61.8/101 ms; worker median/max **90.5/117.5 ms** (both under 200 ms). Initial JavaScript fell from 1,709,402 to 1,259,803 gzip bytes.
- **Target miss:** 7 measured main-thread tasks exceed 100 ms; longest 665 ms. `--assert-targets` exits nonzero. V8 profiling identifies development React `jsxDEV` rendering as dominant. No target/test was changed or result hidden.
- Offline fallback works after local assets are preloaded: validation, completion, formatting, layout, and unknown CRs pass with zero external HTTP(S) requests.
- Verification: `npm test` — 20 files, 138 tests passed; typecheck/lint/build — exit 0; `npm run test:e2e` — 39 tests passed. Schema store async waits allow 10 seconds for real schema compilation under load; assertions are unchanged.

### Task 8 — Monaco and bundle optimization: done

- Added `scripts/check-bundle.mjs` and `npm run test:bundle`. The current bundle initially failed at 1,259,828 gzip bytes with unrelated Monaco languages/workers; it now passes at **212,436 gzip bytes** with a 350,000-byte limit.
- Lazy-loads SourceEditor and imports only Monaco editor API, YAML contribution, required editing controllers, and editor worker. Find/Replace, completion, formatting, clipboard, folding, and existing editing behavior pass. No non-YAML languages/workers are emitted.
- Added a real blocked-chunk E2E proving the six-node graph initializes while Monaco loads. Offline schema/editor behavior still passes after local asset caching.
- Final sizes in `docs/M2_PERFORMANCE.md` and `docs/m2-task8.json`: initial 675,230 raw / 212,436 gzip (baseline 6,280,893 / 1,702,160); all JavaScript 2,354,423 gzip; lazy SourceEditor 806,635 gzip.
- Final worker analysis median/max 68.4/90.1 ms, passing the unchanged target. Main-thread long-task target still misses: 6 tasks, longest 582 ms, recorded without changing the assertion.
- Verification: `npm test` — 20 files, 138 tests passed; typecheck/lint/build — exit 0; `npm run test:bundle` — passed; `npm run test:e2e` — 40 tests passed.

### Task 9 — backend boundary contract: done

- Replaced the high-level helper note with a complete future M5 contract and threat model in `docs/ARCHITECTURE.md`.
- Covers literal loopback/Host checks, exact Origin allowlist, 256-bit `X-KubeCanvas-Session` pairing, strict request/argument allowlists, no shell/arbitrary filesystem, actual-byte limits, timeouts, full process-group cancellation, `0700` isolation, symlink protection, and Secret-safe errors/logs.
- `src/docs/backend-contract.test.ts` failed before the section existed and now passes. No server code, listener, dependency, renderer, or cluster capability was added.

### Task 10 — independent security review and final acceptance: done

- Independent review reported two high and six medium findings. Every issue was reproduced with failing tests before implementation; remediation and final verdict are in `docs/SECURITY_REVIEW.md`.
- Fixed stale `savedSource`, anchored/tagged/folded/multiline/quoted Secret detection, linear hint scanning, migration backup scrubbing/deletion, tombstones, all-variant warnings, source and layout initialization races, and parser redaction.
- Replaced synchronous ZIP inflation with bounded asynchronous feeds, yields, termination, and per-callback limits. Added 32 MiB bomb/invariant and browser allocation checks.
- Final independent verdict: **no critical or high findings remain**. A second residual round also closed folded Secret detection, regex backtracking, and layout hydration races.
- Updated `README.md`, `docs/ARCHITECTURE.md`, `API.md`, `SUPPORTED_RESOURCES.md`, `FUNCTIONALITY.md`, `ROADMAP.md`, `ACCEPTANCE.md`, `DEPENDENCIES.md`, `M2_PERFORMANCE.md`, and `SECURITY_REVIEW.md`. No functionality was lost and no M3 work started.
- Final gates: `npm test` — 21 files, **149 tests passed**; typecheck/lint/build — exit 0; `npm run test:bundle` — **212,825 gzip bytes**, no non-YAML assets; `npm run test:e2e` — **46 passed (3.3m)**; dedicated axe command — **7 passed (45.7s)**.
- Final performance: worker analysis median/max **84/109.3 ms**, passing. Main-thread target still missed: **8 tasks over 100 ms, longest 665 ms**; exact failed assertion and environment are in `docs/ACCEPTANCE.md` and `docs/m2-final-performance.json`.
- The intentional stale-tab test helper now expects `Save conflict` for the stale write and verifies the newer stored name remains; it passes without weakening conflict detection.

**Done:** all M2 tasks 1–10, including independent security review, final documentation, and final gates.

**In progress:** none. M2 is complete with the documented main-thread rendering limitation.

## M3 execution

### Carry-over fix 2 — real Monaco E2E input: done

- Replaced hidden `textarea.ime-text-area` paths with `.native-edit-context` and `.view-line` in `e2e/helpers.ts`, `lazy-editor.spec.ts`, `schema.spec.ts`, and persistence readiness.
- Removed all Monaco `editor.trigger` calls and `/node_modules/.vite` imports from schema tests. Autocomplete uses real Control+Space and Enter with inserted-YAML assertions. Formatting uses real Shift+Alt+F online and offline.
- Readiness uses attached native edit context because it is visually hidden until focused; repeated edits focus it directly to avoid scrolled `.view-line` interception.
- Verification: typecheck/lint exit 0; `npm run test:e2e` — **46 passed (3.7m)**, including all original workflows and both real-input schema tests.

### Carry-over fix 1 — production performance measurement: done

- Added `--production` to `scripts/measure-m2.mjs`, serving the real build through `vite preview` and calling the app's `globalThis.KubeCanvas` diagnostics API. Development and production modes use the same 500-node workload and assertions.
- Development result: direct analysis 48.2/75.8 ms, worker 60.2/92.8 ms, 7 long tasks over 100 ms, longest 491 ms.
- Production result: direct analysis 48.9/64.7 ms, worker 60.6/85.1 ms, **2 long tasks over 100 ms, longest 177 ms**. Both analysis targets pass; the main-thread target still fails and moves to M3 task 6 unchanged.
- Evidence: `docs/m2-development-before-m3.json`, `docs/m2-production-before-m3.json`, and `docs/M2_PERFORMANCE.md`.

### Task 1 — kind registry and schema expansion: done

- Added separate kind modules for section 8 workloads, networking, configuration, storage, security/identity, scaling/scheduling, and infrastructure, exposed through pure `kindRegistry` / `getKindModule`. Unknown and same-kind other-group resources do not borrow semantics.
- Added 27 pinned v1.34.12 schemas with lazy loading and base64 `byte` validation. CRDs, Gateway resources, Knative, and custom resources explicitly return `schema unavailable`; no substitute was invented.
- Updated schema and dependency provenance in `src/schema/README.md` and `docs/DEPENDENCIES.md`. Every per-kind asset is measured in `docs/m3-task1.json`.
- Verification: `npm test` — 22 files, **194 tests passed**; typecheck/lint/build — exit 0; `npm run test:bundle` — **215,069 gzip bytes**, no non-YAML assets. Total lazy JavaScript is 3,064,183 gzip bytes; no new runtime dependency was added.

### Task 2 — complete resource and reference semantics: done

- Added registry-driven extraction/resolution for Pod configuration/identity/storage/scheduling, Ingress/Gateway backends and ReferenceGrants, RBAC, HPA/PDB, CRDs, and NetworkPolicy selectors. Missing targets and grants show exact `not found in this project` nodes, edges, and diagnostics.
- Added ReplicaSet/Job expansion, StatefulSet ordinals and per-ordinal claims, DaemonSet eligible-Node scheduling, and no invented CronJob/Pods. Scheduling respects node selectors, required affinity, NoSchedule taints, and tolerations.
- Fixed a StatefulSet infinite PVC expansion by iterating only original Pods; ordinals now use stable IDs/names and claims follow `data-db-0`, `data-db-1` conventions.
- Added `src/core/m3-references.test.ts` for positive, missing-target, wrong-namespace, optional/built-in, grant, selector, storage, CRD, and expansion fixtures. Added `e2e/references.spec.ts` for edge inspection and visible workload behavior.
- Verification: `npm test` — 23 files, **204 tests passed**; typecheck/lint — exit 0; `npm run test:e2e` — **48 passed (3.6m)**.

**Done:** both carry-over fixes and M3 tasks 1–2.

### Task 3 — seven views of one graph: done

- Commit `c6540af` adds Application, Network, Workload, Cluster, Storage, Security, and Namespace modes over the same graph DTO, with query filtering, relationship highlighting, persistent view mode, and namespace/Node expand/collapse.
- Manual positions survive real drag → mode-switch assertions in both themes. Legacy `design` state migrates to `application`; direct IndexedDB assertions verify saved view mode.
- Boundary controls use React Flow's viewport portal rather than measured nodes, eliminating the reproduced ResizeObserver loop. A mode-switch regression test proves collapsed Cluster groups cannot hide Application resources.
- Verification: 7 view-model tests and 2 themed seven-mode browser tests pass; typecheck/lint exit 0.

### Task 4 — applicable inspector tabs and explanations: done

- Commit `5c09f17` adds registry summaries/explanations, redacted annotations and Configuration, applicable Relationships/YAML tabs, and synthetic-resource behavior. Events stay absent without a cluster connection.
- Roving keyboard order now includes Configuration. New tests cover standalone/related/synthetic kinds and Secret/embedded-annotation redaction.
- New axe coverage exposed and fixed selected-row and Monaco YAML-key light-theme contrast plus keyboard-focusable scroll panels. Every applicable Service tab passes axe at 375/768/1280 in both themes.
- Verification: 4 focused inspector test files plus contrast tests pass; 6 themed inspector browser tests pass.

### Task 5 — safe export workflows: done

- Commit `722d49f` adds standalone SVG, native-canvas PNG, single-page JPEG-backed PDF, allowlisted inventory/relationship JSON, byte-exact source YAML, and full project JSON. Diagram/raster code is lazy; no runtime dependency was added.
- Reports/diagrams exclude raw configuration and Secret values. Source/project exports require per-action confirmation independently of storage consent; project detection covers every variant's `source` and `savedSource`.
- Real browser downloads verify SVG metadata/legend/labels, PNG signature/decode/nonblank pixels, PDF objects/EOF, JSON DTOs, exact YAML, and cancelled/accepted Secret confirmations. PDF unit fixtures verify binary xref offsets.
- Independent read-only export audit verdict: **no critical/high findings**. Residual note: raster/download rely principally on real-browser coverage rather than dedicated unit tests.
- Verification: 219 unit/component tests in 28 files; 5 export browser tests (download workflow plus four themed axe cases); typecheck/lint/build/bundle exit 0.

### Task 6 — production rendering follow-up: done

- Commit `3c768e7` avoids full Secret classification parses for sources without Secret markers and splits full layouts above 200 nodes into 100-node, double-frame-aligned commits. Small/incremental updates remain atomic; cancellation, IDs, positions, and final graph counts are unchanged.
- Before: direct analysis 49.1/60.1 ms, worker 72.2/80.1 ms, 2 tasks over 100 ms, longest 216 ms. After: direct 59.5/63.1 ms, worker 63.6/92.1 ms, **0 tasks over 100 ms, longest 81 ms**.
- The unchanged `node scripts/measure-m2.mjs --production --assert-targets --profile --output docs/m3-performance-after.json` command exited 0. Exact environment/method/raw JSON/CPU profiles and limitations are in `docs/M3_PERFORMANCE.md`.

### Final integration and acceptance: done

- Commit `f25dd01` updates three legacy browser files for intended M3 behavior: explicit `design` → `application` migration while preserving `design` in the readable backup, default `application` persistence, and Configuration in keyboard order. All four originally failing assertions passed before the full rerun.
- `npm test` — 28 files, **219 tests passed**.
- `npm run typecheck`, `npm run lint`, and `npm run build -- --logLevel error` — exit 0.
- `npm run test:bundle` — **221,334 gzip bytes**, limit 350,000; `forbiddenLanguages: []`, `forbiddenWorkers: []`.
- `npm run test:e2e -- --reporter=line` — **61 passed (5.7m)**, including real Monaco Control+Space/Enter and Shift+Alt+F online/offline.
- Dedicated axe command — **16 passed (1.9m)** for responsive layouts, every applicable inspector tab, and export menus at required widths/themes.
- Independent export review ended with no critical/high findings. Earlier task-3/4 agent attempts failed from provider 429/queue overload; no independent review is claimed for those tasks. Main-session diff review, failing tests, and browser evidence were used instead.
- Updated README, architecture, API, dependencies, functionality, roadmap, acceptance, performance, and this worklog. No `docs/FUNCTIONALITY.md` entry was removed and no changes were pushed.

**Done:** both carry-over fixes and all six M3 tasks, final documentation, independent export review, and final gates.

**In progress:** none. M3 is complete; status is `WAITING`.

**Exact next step:** wait for an explicit M4 instruction. The proposed six-task learning/analytical-simulation plan is in `docs/ROADMAP.md`; M4 is not approved and no M4 implementation has started.

## M4 execution — approved with expanded curriculum and scenario scope

M4 is approved; M5 is not approved. `agent-status.local` is `WORKING`.

### Carry-over and constraints

- M3 acceptance commands are clarified in commit `20c00e9`: the 61-test full browser suite and 16-test focused axe subset have separate exact commands and are not additive.
- Independent M3 task 3/4 review is pending; any critical/high finding requires a failing test before its fix.
- Required order: three complete eight-part lessons for Deployments/replicas, Services/selectors (including scenario G), and ConfigMaps/Secrets; then every other beginner, intermediate, and advanced module in prompt.md section 13. Only genuinely M5/M6-dependent steps may be marked `Requires M5/M6`.
- Every section 12 scenario and configuration-error family must use pure `src/core` functions with step-by-step explanations and `Simulated` labelling. Simulations never mutate source or become observed/exported state.
- Every real editor/lesson configuration change gets a graph-diff-derived plain-language summary with no Secret values. Progress and answers use IDs/completion state only, never source or free-text Secret-bearing content.
- No new runtime dependency/system tool, no pushing, no weakened/skipped/deleted tests, real Monaco E2E in both themes plus axe, and production <200 ms / zero >100 ms targets remain unchanged.

### Implementation plan

1. Finish M3 review carry-over, then establish shared simulation/diff/lesson types and failing contract tests.
2. Implement and independently review pure scenario evaluators and graph-diff summaries.
3. Build the full lesson catalog with real example manifests and eight-part progress contracts for every module; mark only genuine M5/M6 steps.
4. Add local Secret-safe progress and learning export, then Learning/Simulation Lab navigation using the existing store/engine and isolated lesson variants.
5. Complete real-Monaco lesson/scenario E2E in both themes, responsive axe matrices, production measurements, independent provenance/progress/export review, documentation, and final acceptance.

**Exact next step:** collect the independent M3 task 3/4 review, resolve any critical/high finding failing-first, then write the shared M4 core contracts.

### M3 carry-over review: done

- Independent tasks 3/4 review found two high layout-preservation defects and medium issues. Failing-first regressions led to `1fbd6d0`: saved layouts merge across filtered views, empty filters retain nodes/viewport, reappearing nodes use saved positions, stale selections clear, collapse keys include mode, applicable tabs recover, custom groups stay isolated, and synthetic annotations/scope grouping are corrected.
- Verification: strengthened themed view E2E and 18 focused unit tests passed. M3 acceptance command reproducibility was committed separately at `20c00e9`.

### M4 core scenarios and change summaries: done

- `3aa0545` adds real graph-diff summaries; `3b132b8` extends them to every normalized-resource field path with scalar values omitted, including old/new Secret values. `7479313` commits summaries at the analysis boundary and adds the shared What changed UI.
- `7782c8a` adds pure scaling, Pod failure, scheduling, networking, storage, and configuration-error evaluators with immutable `Simulated` graphs and ordered evidence. Actual registry/reference/expansion behavior is reused; no live outcome is invented.
- HTTPRoute rules backendRefs and DaemonSet Pod-template scheduling defects were reproduced and fixed during real lesson fixtures.

### M4 complete curriculum: done

- `4901bf9` adds sanitized progress records; `a756d21` completes the 8 beginner lessons, `1be546e` the 10 intermediate lessons, and `16c8f7a` the 9 advanced lessons. All 27 have real YAML and all eight parts with real challenge predicates.
- First three lessons cover Deployment scaling, scenario G selector break/repair, and ConfigMap/Secret redaction. Advanced lessons include weighted Gateway/mesh intent, CRD group boundaries, scheduling, reconciliation, networking, storage, desired GitOps snapshots, and independent east/west contexts. No whole module or required part is deferred to M5/M6.
- Verification: 54 learning tests cover all definitions, experiments, challenges, advanced engine fixtures, Secret progress safety, and snapshot/context behavior.

### M4 labs, progress export, and browser coverage: done

- `af608ee` adds Learning/Simulation Lab navigation using dedicated lesson variants, real Monaco/GraphCanvas/Inspector, eight-part progress, and local pure simulation overlays. `d6cf724` adds sanitized `kubecanvas-learning-v1` export and simulated-graph rejection in architecture exporters.
- `5c20f16` adds occurrence-aware real Monaco edits, disconnected-selector overlay, complete first-three themed lesson flows, all-scenario themed flows, and responsive lab/curriculum/multi-cluster matrices. Playwright uses `--bypass-lock` for stale-test-server recovery.
- `ab983c8` restores dense-label separation and unresolved-edge keyboard inspection after the new summary changed graph geometry.
- Browser evidence: all 75 tests passed in the final complete run; first three lessons pass in both themes with 8/8 saved progress and restored Architecture source, learning export contains no Secret fixture, every scenario passes both-theme axe, and six responsive lab tests pass.

### M4 independent review and remediation: done

- Initial M4 review found no critical/high findings and four medium findings: grouped workloads, standalone/observed failure, stale analysis, and storage binding wording.
- `125382c` flattens PodGroups for calculations/selection, handles standalone/observed rules and raw.status, adds `isCurrentAnalysis` guards in both labs, and changes storage text to declared intent. `88422c4` closes the remaining 11→12 / 11→10 selector-threshold accounting case with direct grouped-failure evidence.
- Final independent verdict: **no critical, high, or medium findings remain**. Static reviewer verification was independent; all quoted test results were executed separately in the main session.

### M4 final gates and M5 boundary

- `npm test` — 39 files, **311 tests passed**; typecheck/lint/build exit 0.
- `npm run test:e2e -- --reporter=line` — **75 passed** in the final complete run, including all previous M1–M3 workflows.
- `npm run test:bundle` — **243,828 gzip bytes**, limit 350,000; no forbidden Monaco assets.
- `node scripts/measure-m2.mjs --production --assert-targets --profile --output docs/m4-performance.json` — direct analysis 57.6/75.5 ms, worker 62.6/100.1 ms, **0 tasks over 100 ms, maximum 92 ms**. Initial entry and final bundle check are both 243,828 gzip bytes. Raw/profile evidence is in `docs/M4_PERFORMANCE.md`.
- Updated README, ROADMAP, ARCHITECTURE, API, FUNCTIONALITY, ACCEPTANCE, DEPENDENCIES, SECURITY_REVIEW, performance evidence, and this worklog. No functionality entry was removed and no changes were pushed.
- Proposed M5 design and threat model are in `docs/M5_DESIGN.md`: official Helm/Kustomize only, loopback helper, Host/Origin/session/argument controls, plugin restrictions, traversal/archive isolation, process-group cancellation, Secret-safe logs/output, and helper-absent behavior. M5 is not approved and no implementation or dependency work started.

**Done:** all M3 carry-overs and all approved M4 tasks, full curriculum, every scenario, real diff summaries, independent reviews, documentation, and final gates.

**In progress:** none. Status will be set to `WAITING` after the documentation commit.

**Exact next step:** wait for an explicit M5 instruction. M6 is not included in the M5 proposal.

## M5 — approved Helm and Kustomize integration

### M4 carry-over: worker error event handled

- The Vite `[Unhandled error] Unknown Error: [object Event]` source was an application defect in both Worker clients: their `onerror` handlers recovered/rejected but left the cancelable `ErrorEvent` unhandled, allowing the browser/Vite error reporter to receive it.
- Added `src/workers/workerErrors.test.ts` first. Both tests failed before the fix with `expected false to be true` for `event.defaultPrevented`; analysis rejection and layout fallback behavior were retained.
- The fix calls `event.preventDefault()` in `analysisClient.ts` and `layoutClient.ts`. The focused regression then passed **2/2**; no worker recovery behavior was removed.
- Real Chromium coverage initially aborted each application worker URL independently and passed **3/3 in 58.7s**, but a later offline-schema run reproduced the same Vite line. The strengthened schema regression failed with `pageerror: ["Event"]`: Monaco's default global handler rethrows its raw worker Event after fallback. `monacoSetup.ts` now consumes only that raw Event and delegates every other value to Monaco's original handler.
- The direct Monaco raw-event regression plus both application-worker aborts and both schema workflows passed **6/6 in 43.3s**. The offline fallback warnings remain, but `[vite] (client) [Unhandled error] Unknown Error: [object Event]` is gone. This proves and closes a matching Monaco source; the exact worker in the old single log cannot be established retroactively.
- M5 is approved with official Go SDKs, no helper network, Windows ACL/Job Object controls, and helper-absent compatibility. M6 remains design-only.

### Toolchain and helper

- Installed official winget packages Go 1.27.4, Helm 3.20.0, Kustomize 5.8.3, and kubectl 1.37.3; Docker/kind were not installed. Exact sources, licences, purposes, all five direct Go modules, and all 117 declared Go modules are recorded in `docs/DEPENDENCIES.md` and `docs/M5_GO_DEPENDENCIES.md`.
- `3566dce` added the loopback Go helper using in-process `helm.sh/helm/v3` and `sigs.k8s.io/kustomize/api`; `529522b` added exact browser-only CORS preflight. No render shells out to a binary or downloads remote content. Native tests cover hostile headers/tokens, limits, cancellation/concurrency, remote HTTP canaries, Secret/log canaries, official goldens, Windows DACLs/junctions and Job Object child-tree termination.
- Follow-up corrections covered versioned health, chart-root-relative values, project-internal `../../base` containment, empty warning arrays, and LF-only Go formatting. Main-session `npm run test:go`, `npm run vet:go`, and `npm run fmt:go` pass. Linux build/test compilation passes without execution. `npm run test:go:race` was attempted and is unsupported: `go: -race requires cgo`; CGO is 0 and no C compiler is installed.
- `98edc2c` moves actual SDK work into a bounded same-executable render worker. The parent owns the job directory and kills/waits for the tree on timeout/cancel; Windows verifies a 512 MiB Job Object limit, and POSIX uses process groups/rlimits. POSIX `setsid` escape remains a limitation. Native hostile-input, timeout/tree/allocation, remote, redaction and official-output tests pass.

### Browser integration and review remediation

- Bounded folder/ZIP/tar/tgz ingestion retains templates, values, `.env`/extensionless inputs, and packed vendored dependencies. Legacy YAML-only import behavior is unchanged. Archive tests cover actual streamed size/ratio/count/depth limits, traversal, links, collisions, invalid UTF-8, and pre-read oversized-File rejection.
- The lazy Helm Explorer uses real Monaco with separate model namespaces, chart structure/options, ordered values files, overlays, cancellation, and named snapshots. Successful output is helper-redacted then browser-redacted before store/Monaco/diffs. Rendered variants use the existing parser/graph/export pipeline; original render inputs remain in-memory and separate.
- Independent browser review found a critical Monaco model collision and high/medium resource/diff defects. Regressions and fixes cover model URIs, streamed JSON caps/deadlines, warning-code validation, intentional empty renders, env inputs, archive preflight, import races, render-summary preservation, and roving tabs. Commits `1291173`, `db6113b`, and `869f335` include the final corrections.
- Live integration corrections covered exact preflight, nil warning arrays, accessible select names, values paths, and visible-workbench test scoping. The complete helper-enabled command `npm run test:e2e:helper -- --reporter=line` passed **10/10 in 1.2m, 1.8m, and finally 1.4m through the scrubbed isolated worker**: both tools in both themes, real Monaco edits and comparisons, axe, and 375/768/1280 responsive coverage.
- `e86bd47` scrubs the production worker environment: empty `PATH`, job-local home/temp, only required Windows `SystemRoot`, and no inherited parent credentials. Native uncached app/isolate tests, vet, gofmt, tidy, and Linux build/test-package compilation pass; Linux binaries were not executed.
- `2eb7a3e` uses canonical `types.Kustomization` decoding to close case-varied host/remote bypasses, enforces dependency expansion budgets before every append with context checks, and rejects malformed typed lists. Their three regressions failed first and now pass.
- `a62c461` closes case-varied Secret/List redaction, and `6666f98` adds Unicode-fold-aware structural duplicate handling while preserving case-sensitive data keys. To avoid incomplete merge support, `8d39277` explicitly rejects all rendered YAML aliases and merge keys with `INVALID_RENDERED_OUTPUT`; ordinary documents and official goldens are unchanged. These regressions failed first and now pass, including the intentional alias/merge rejection; the final helper suite is 10/10 in 1.4m. Independent final re-review is pending after provider overload.
- The complete helper-free command `npm run test:e2e -- --reporter=line` passed **79/79** in 11.7m, 8.4m, and 11.3m, then **80/80 in 8.7m** after adding the pending-import race. All prior workflows, helper absence, and Monaco/worker regressions pass; the original unhandled `[object Event]` did not recur. A distinct ResizeObserver warning appeared during second-tab persistence in two full runs; the isolated strengthened second-tab test passed with no `pageerror`, so its longer-sequence root remains unconfirmed.

### Production evidence

- `node scripts/measure-m2.mjs --production --assert-targets --profile --output docs/m5-performance.json` exited 0 on the final rerun: direct 54.1/80.5 ms, worker 62.4/100.7 ms, **0 tasks over 100 ms** (maximum 100 ms). An immediately preceding identical run reported **1 task at 102 ms** and exited 1; the miss is retained in `docs/M5_PERFORMANCE.md` and was not used to change the assertion.
- `npm run test:bundle` — **244,716 / 350,000 gzip bytes**, `forbiddenLanguages: []`, `forbiddenWorkers: []`. M5 lazy chunks and method are recorded in `docs/M5_PERFORMANCE.md`.
- Current full unit/static gates: **46 files, 409 tests passed**; typecheck/lint/build exit 0. The existing transitive DOMPurify package is overridden to 3.5.1 (Apache-2.0) without changing Monaco; `npm audit --omit=dev` reports **0 vulnerabilities**, both schema E2E tests pass, and the initial entry is unchanged.

### M5 final acceptance

- Independent browser follow-up verdict: all three medium findings closed, no critical/high in scope. Independent helper final verdict at `8d39277`: **CLOSED — no critical, high, or medium findings remain in the inspected scope**. All earlier findings were fixed and rechecked; provider overloads were retried, not skipped.
- Final main-session gates: **46 files, 409 tests passed**; typecheck/lint/build exit 0. Native uncached Go tests: app **19.479s**, isolate **1.354s**; vet/gofmt/tidy and Linux build/test-package compilation pass. Race remains unsupported (CGO 0, no C compiler); Linux binaries were not executed.
- Final browser gates: **80/80 helper-free tests in 8.7m** and **10/10 helper-enabled tests in 1.4m**. Final bundle: **244,716 / 350,000 gzip bytes**; `npm audit --omit=dev` reports **0 vulnerabilities**.
- `docs/ACCEPTANCE.md`, `docs/SECURITY_REVIEW.md`, and all required architecture/API/resource/dependency/performance/functionality documents are updated. `docs/M6_DESIGN.md` proposes a separate opt-in cluster helper, read-only observed state, telemetry and optional AI without approving implementation.

**Done:** all approved M5 work, review remediation, acceptance evidence, and the M6 design proposal. No changes were pushed.

**In progress:** none. Status will be set to `WAITING` after the final documentation commit.

## M6 — approved cluster, telemetry and AI

### M5 carry-over: import/layout margin closed

- The unchanged 500-node production harness showed 100 ms tasks and intermittent assertion misses in the user's runs; the new local baseline was 78 ms. Profiling showed repeated 50–80 ms tasks around each 100-node commit plus a redundant full 500-node commit.
- `src/components/graphUtils.ts` now plans 50-node chunks and `GraphCanvas` avoids a duplicate full commit. The regression failed first on missing chunk support, then caught exact-multiple/remainder bugs before passing. Both themed graph-advanced workflows pass with identical final graph semantics.
- Five consecutive production runs passed with longest tasks **69, 68, 60, 85, and 64 ms** — maximum **85 ms**, zero tasks over 100 ms. Raw before/after results and CPU profiles are committed in `docs/m5-before-m6*` and `docs/m5-after-m6-{1..5}*`, with analysis in `docs/M5_PERFORMANCE.md`.
- Final gates for this carry-over: **410 unit tests in 46 files**, typecheck/lint/build, **244,756 gzip bytes**, and 2/2 graph-advanced browser tests. No assertion, measurement method, fixture, or functionality changed.

### Toolchain and real test control planes

- Official research/pins: client-go/apimachinery v0.37.3, setup-envtest v0.25.3, envtest v1.37.0 with etcd v3.7.0, Prometheus v3.16.0, and otelcol v0.166.0. Go module versions/licences/purposes are recorded as they are integrated.
- Envtest assets downloaded through setup-envtest with checksum verification enabled. Independent SHA-512 matches the published value; `kube-apiserver --version` reports Kubernetes v1.37.0 and `etcd --version` reports 3.7.0. Assets are under `%LOCALAPPDATA%\kubebuilder-envtest`.
- Prometheus and otelcol Windows archives are extracted only after published SHA-256 matches, using `scripts/install-m6-tools.mjs` (`--offline` re-verification). They are ignored under `tools/m6/` and not started by default.
- kind 0.33.0 installed successfully through `Kubernetes.kind`. Docker Desktop 4.101.0 installation failed with exit `2316632070` because its installer requested an administrator/UAC prompt. No elevation, WSL workaround, reboot, or licence workaround was attempted. Envtest work continues; if the blocker remains, final status will be `BLOCKED` with the exact user commands.
- Separate `cluster:dev` launcher and `/__kubecanvas/cluster-session` pairing route are committed. Ordinary `npm run dev` and M5 `helper:dev` are unchanged.

**Sequence:** cluster read path and watch/drift are complete; telemetry is in progress, followed by AI and final acceptance. M7 is plan-only.

### Watch and observed drift: complete

- `971c9fb` adds resumable read-only helper watches; `6aca1c5` canonicalizes cluster-scoped observed IDs; `f6e57cb` adds the typed bounded watch client; `1533bc4` connects live observed drift to the Cluster Explorer UI.
- Real envtest evidence covers bookmarks, resource-version expiry with HTTP `410` and relist, 103-object pagination, chunked relists, and reconnect/resume behavior.
- Real Chromium coverage drives actual watch `ADDED`, `MODIFIED`, and `DELETED` events in both dark and light themes. The drift projection exposes all six states — `matching`, `modified`, `desired-only`, `observed-only`, `stale`, and `unknown` — and handles stale observed snapshots rather than presenting them as current.
- Independent watch, client, drift, and UI reviews all approved the stage with no open critical/high findings.

### Watch/drift central verification

- `npm test` — **51 files, 615 tests passed**.
- `npm run test:e2e:cluster -- --reporter=line` — **16 cluster Playwright tests passed**.
- `npm run test:e2e -- --reporter=line` — **81 original helper-free browser tests passed**.
- `npm run test:e2e:helper -- --reporter=line` — **10 M5 helper-enabled browser tests passed**.
- Full Go tests, vet, gofmt, module-tidy verification, and Linux build/test-package compilation passed; Linux binaries were not executed.
- Production `npm run build`, `npm run typecheck`, and `npm run lint` exited 0.
- Existing ResizeObserver, Monaco worker, and chunk messages remained non-fatal warnings; they were not test or gate failures.

**Done:** the M6 watch/drift implementation, real envtest/browser evidence, independent reviews, and central gates above.

**Next / not complete:** telemetry and AI are next and are not complete. kind/Docker end-to-end validation remains blocked by Docker's administrator/UAC requirement. M6 is not accepted.

**M7:** plan-only and not approved.

### Real Prometheus and OpenTelemetry telemetry: implemented

- The separate cluster helper now accepts telemetry destinations only at startup through `KUBECANVAS_PROMETHEUS_URL` and `KUBECANVAS_OTEL_URL`. Each must be an exact HTTP(S) literal-loopback origin with an explicit port; requests cannot supply or redirect to another destination.
- Real Prometheus coverage executes instant and range PromQL against a real Prometheus server. OpenTelemetry coverage emits actual OTLP/HTTP metrics through the OTel SDK into an OpenTelemetry Collector, then queries the OTLP-produced series through the collector's Prometheus exporter. The two provider IDs and their traffic overlays remain distinct.
- Typed browser/helper DTOs preserve provider, query window, timestamps, values, and warnings. Empty results, missing points, unresolved Service mappings, unavailable providers, and partial label handling produce explicit states, not healthy zero-traffic claims or selector-inferred traffic.
- `npm run test:e2e:telemetry -- --reporter=line` passed **4/4** real telemetry browser workflows. Credential-bearing Playwright configurations set `trace: 'off'` so network credentials cannot be retained in traces.

### Consented OpenAI/Ollama AI: implemented with fixture verification only

- AI is disabled unless `KUBECANVAS_AI_PROVIDER` and `KUBECANVAS_AI_MODEL` are present at helper startup. `KUBECANVAS_AI_API_KEY` is environment-only for OpenAI and must be absent for Ollama; no credential is persisted or displayed.
- Production destinations are fixed to OpenAI HTTPS `https://api.openai.com:443` and loopback Ollama `http://127.0.0.1:11434`; callers cannot select an arbitrary AI URL.
- The UI selects at most eight drift entries, sanitizes resource/telemetry context, shows the exact serialized outbound context, and requires fresh per-request consent. Requests have no tool or action capability. Provider details and every answer remain **NOT VERIFIED**; AI cannot establish observation, drift, traffic, or export verification.
- `npm run test:e2e:ai -- --reporter=line` passed **4/4** AI browser workflows against controlled provider fixtures. **No live AI provider was called or verified.**

### Current M6 central verification and pending acceptance

- `npm test` — **57 files, 873 tests passed**.
- `npm run test:e2e -- --reporter=line` — **81 original helper-free browser tests passed**.
- `npm run test:e2e:helper -- --reporter=line` — **10 M5 helper-enabled browser tests passed**.
- `npm run test:e2e:cluster -- --reporter=line` — **16 cluster tests passed**; `npm run test:e2e:telemetry -- --reporter=line` — **4 telemetry tests passed**; `npm run test:e2e:ai -- --reporter=line` — **4 AI tests passed**.
- Full native Go tests, vet, gofmt, module-tidy verification, and Linux build/test-package compilation passed. Linux binaries were not executed. Go race remains unsupported on this host because CGO is disabled and no C compiler is installed.
- Production build, typecheck, lint, and bundle checks passed. Initial JavaScript is **244,867 gzip bytes**, below the 350,000-byte limit, with no forbidden Monaco languages/workers.
- Five unchanged 500-node production performance runs passed with longest import/layout tasks **53, 76, 53, 56, and 58 ms**, maximum **76 ms**, and zero tasks over 100 ms. Direct/worker analysis maxima remained below their separate 200 ms targets; exact results are in `docs/M6_PERFORMANCE.md`.
- Independent component reviews for the implemented cluster/watch/drift, telemetry, and AI scopes all approved. Both final integrated reviews now **APPROVE with no remaining critical, high, or other findings**. Earlier HTTP 429/overload attempts were retried rather than treated as approvals.

### Post-reboot acceptance result

- Reruns confirmed **81/81 original browser**, **10/10 M5 helper**, **16/16 cluster**, and **4/4 real telemetry** tests. Full unit/static/Go/module/Linux compilation checks also passed. The complete pre-reboot AI matrix passed **4/4**.
- The user's real `ollama.exe` still listens on `127.0.0.1:11434` and was not stopped or taken over. The reviewer will arrange the fresh browser fixture rerun; this is not a standalone M6 blocker. AI evidence includes the pre-reboot 4/4 run plus subsequent route/unit/full-suite hardening and final independent approval.

**Current status: WAITING for final review.** M6 cluster/watch/drift, real telemetry, and consented AI are implemented with the evidence above. A live AI provider was not called or verified. With user approval, the reviewer created `C:\Users\Masan\.wslconfig` with `kernelCommandLine = cgroup_no_v1=all`, ran `wsl --shutdown`, and restarted Docker Desktop. Docker reports **CgroupVersion 2**; no `failCgroupV1: false` workaround was used. The main session's kind real-Pod/RBAC/watch/reconnect checks passed, including **7 observed resources**, **5 RBAC denials**, watch lifecycle and reconnect; every test cluster was deleted. AI label regression `d6fd483` is independently approved, and the reviewer will rerun the browser suite. M7 remains plan-only and not approved.

## M7 implementation and final acceptance chronology

M6 was accepted at `1c76ca9`, including the reviewer's fresh **5/5 AI** run and production longest tasks **59/62/64/84/82 ms**. M7 was then approved as the final planned milestone. The committed plan is `0637c18`; no M8 is authorized and nothing was pushed.

### Implemented and committed

- `0f1cbc9`: managed kind create/check/delete with pre-existing-cluster protection plus five baseline performance results **61/73/106/64/100 ms** and all CPU profiles.
- `5e828ac`: explicit Auto layout regression fix and four real reduced-motion browser tests. The test first exposed saved positions preventing a requested full layout.
- `6dc81ff`: reviewed allowlisted cloud exec backend with default rejection, exact per-context confirmation, canonical paths, bounded process execution, strict memory-only token refresh, and real fake-plugin attacks. GKE is ADC-only so bare gcloud/token-cache mode cannot run.
- `61ca791`: browser prepare/confirmation flow with Map-based context isolation, fresh-plan refresh, deferred Stop/disconnect generation guards, strict EKS DTO checks, and actual fake-plugin canary evidence.
- `e1c6327`: Windows/Ubuntu quality workflow with pinned official actions and every supportable gate.
- `a510cfb`, `ec0e4c4`: pinned non-root app/helper container, same-origin exact-route proxy, and real M5/cluster health plus rejected cloud-prepare smoke.
- `03ee389`: manual short-lived ServiceAccount-token path, deployment/RBAC/troubleshooting docs, and real both-theme TokenRequest workflows.
- `9fc669e`, `55aaaca`, `9d7e85a`, `a57717f`: failed-performance evidence, final integration evidence, milestone-status corrections, and no-loss M7 functionality inventory.

### Executed gates and independent reviews

- **58 files / 928 unit tests**, **85/85 main browser**, **10/10 M5 helper**, **20/20 cluster**, and **4/4 real telemetry** passed. Cluster includes two real-token and two cloud-confirmation workflows; all credential-bearing traces remain off.
- Full Go fmt/vet/test, module tidy/verify, typecheck, lint, production build, **244,881-byte** initial gzip bundle, and production audit **0** passed. Workflow static checks and all four action SHAs were verified.
- Managed kind passed all eight checks at the final implementation and left zero clusters. Container smoke passed both default-disabled helpers, real M5/cluster health, rejected cloud prepare, credential-safe logs, and removal of all four containers. Nothing was pushed.
- Independent kind/performance/reduced-motion, exec backend, exec browser, and CI/container/deployment reviews approved after remediation. Findings fixed included second-stage GKE PATH/token caching, real ExecCredential `spec`, termination/cancellation races, prototype-named contexts, stale-plan refresh, EKS DTO validation, provider-canary evidence, and token-safe test failures.

### Remaining acceptance blockers

- The final production series at `03ee389` **failed**: **116/134/111/93/88 ms**, with at least one task over 100 ms in every run. Every profile is retained. The data does not identify a new dominant M7 function and no assertion was changed; a quiet series is still required.
- The real Ollama listener occupies `127.0.0.1:11434`. The reviewer/user must pause it for the final AI fixture and restart it afterward; the main session does not take over that listener.
- A separate quick full-M1–M7 source audit is in progress with an eight-unit validated coverage ledger. Its final verdict is not yet claimed.

**Current status: WORKING, not accepted.** The implementation is committed, but M7 remains unfinished until the independent audit, AI fixture, and performance acceptance all succeed.
