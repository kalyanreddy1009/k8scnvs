# Functionality inventory

This inventory was recorded before M2 and is rechecked at each milestone. It proves the M1/M2 feature set has not regressed and records each addition with evidence. The M2 development long-task miss remains documented; the M3 production target passes.

## Current user-visible features

| Feature | Implementation | Proof |
| --- | --- | --- |
| Secret-safe YAML inspection | `src/core/index.ts` redaction plus `src/components/Inspector.tsx` | M1.1 annotation, nested List, parser-error, and rendered-inspector tests |
| Located label/selector validation | `src/core/index.ts` string-map validation | M1.2 non-string label/selector tests, including version `1` versus `"2"` |
| Workload selector validation | `src/core/index.ts` matchLabels and matchExpressions evaluation | M1.3 tests for required selectors, mismatch, and all four operators |
| Selectorless, ExternalName, and scaled-to-zero explanations | `src/core/index.ts` Service diagnostics | M1.4 tests distinguish intentional endpoint management, CNAME, zero replicas, and wrong selectors |
| API-group + kind semantics and scope | `src/core/index.ts` resource maps | M1.5 Knative test and M1.8 scope/unknown-CR tests |
| List expansion and generated identity | `src/core/index.ts` item normalization and placeholders | M1.6 List, null-replica, and generateName tests |
| YAML merge keys and interoperability warnings | `src/core/index.ts` parser options and scalar checks | M1.7 merge and quoted/unquoted scalar tests; `docs/ARCHITECTURE.md` YAML differences |
| targetPort diagnostics | `src/core/index.ts` definition and resolution checks | M1.9 numeric, named, invalid, unresolved, and valid port tests |
| Per-document current/stale analysis | `src/core/index.ts` document results and `src/store/workspace.ts` snapshots | M1.10 and store snapshot tests |
| Previous-project import isolation | `src/store/workspace.ts` `importSource` and App empty state | `src/store/m1.test.ts`; both-theme bad-import E2E |
| Global expected-node cap and expandable Pod groups | `src/core/index.ts` global budget and `src/components/GraphCanvas.tsx` expansion | `src/core/m1-graph.test.ts`; advanced group E2E |
| Stable dragged positions and viewport | `src/components/graphUtils.ts` and incremental GraphCanvas layout | `src/components/graphUtils.test.ts`; advanced layout E2E |
| Keyboard node/edge inspection and ARIA tabs | `src/components/GraphCanvas.tsx`, `src/components/Inspector.tsx`, `src/App.tsx` | `src/components/Inspector.tabs.m1.test.tsx`, `src/App.m1.test.tsx`, keyboard E2E |
| Accessible mobile explorer and resize fitting | `src/components/TopBar.tsx`, native dialog in `src/App.tsx`, GraphCanvas ResizeObserver | App drawer test, 375px E2E, advanced resize-fit check |
| Accessible dark/light themes and increased contrast | `src/index.css`, Monaco themes, category tokens | `src/styles/contrast.test.ts`; axe at 375/768/1280 in both themes |
| Ordered Pods, non-overlapping labels, complete legend | `src/components/graphUtils.ts` and GraphCanvas adapters | `src/components/graphUtils.test.ts`; advanced label/order/legend E2E |
| Unsaved-change and not-saved warning | `src/App.tsx` `beforeunload` listener plus Secret/storage states | `src/App.m1.test.tsx` M1.18; persistence workflow tests for safe-save, blocked-Secret, and storage-failure warnings |
| Automated unit/component validation | `src/core`, `src/store`, `src/components`, `src/styles`, `src/docs` tests | `npm test`: 13 files, 97 tests passed |
| Browser and accessibility validation | `e2e/workflows.spec.ts`, `responsive.spec.ts`, `graph-advanced.spec.ts` | `npm run test:e2e`: 18 tests passed |
| Phase 1 marked partial | `docs/ROADMAP.md` | `src/docs/roadmap.test.ts` |

## M2 capabilities and evidence

| Capability | Implementation and acceptance proof |
| --- | --- |
| Versioned local projects | Native IndexedDB schema v2 with create, rename, import, reopen, delete, autosave, variants, saved layouts, and design view mode. Real migration/reload/reopen/delete E2E proves preservation and stale-revision rejection. |
| Secret persistence consent | `src/persistence/secrets.ts` and repository sanitization cover direct, List, annotation, and unparseable suspects. File/project Not saved states and leave warnings persist without opt-in; other files save; revocation deletes stored source. Persistence workflow E2E and 7 classification tests. |
| Storage failure/concurrency handling | Explicit quota, blocked upgrade, unavailable IndexedDB, and conflict states. Real two-tab E2E proves no stale overwrite; migration backup and no-loss project-switch tests. |
| Multiple files and tabs | Versioned files, accessible tabs, dirty tracking, source-aware navigation, and one variant-wide graph with cross-file selectors. `src/core/m2-files.test.ts`, store tests, and multi-file E2E. |
| Exact resource identity and variants | API group + kind + namespace + name only; no version/path. Located duplicates name both declarations; independent variants allow the same identity. Core tests and duplicate E2E. |
| Folder and ZIP import | `src/ingestion/archives.ts` uses streamed `fflate` with actual-byte size/count/depth/ratio checks and exact source preservation. 11 ingestion tests plus valid/traversal/bomb/folder E2E; rejected imports preserve the graph. |
| Offline schema editing | Bundled v1.34.12 Pod/Service/Deployment strict schemas, Ajv diagnostics, completion, and formatting. Unknown resources report `schema unavailable` and stay editable. Offline E2E has zero external HTTP(S) requests. |
| Core module split | `model`, `parser`, `relationships`, `graph`, `redaction`, and `analysis` modules behind `src/core/index.ts`; all original imports/tests pass and no UI imports exist in core. |
| Cancellable workers | Core/schema analysis and ELK use Workers with active-job termination, latest-result commits, and safe fallbacks. Real obsolete-result E2E and existing layout/viewport tests pass. |
| Monaco/bundle optimization | Lazy SourceEditor, YAML contribution, and required controllers only. `npm run test:bundle`: 212,825 gzip bytes, no non-YAML assets; blocked-chunk E2E proves graph-first initialization. |
| Performance proof | Final worker analysis median/max 84/109.3 ms, passing <200 ms. **Main-thread target missed:** 8 tasks over 100 ms, longest 665 ms, in development React rendering. Exact evidence is in `docs/M2_PERFORMANCE.md`; no target/test was changed. |
| Backend boundary contract | Documentation-only Host/Origin/session/argument/timeout/cancellation/isolation contract and threat model. `src/docs/backend-contract.test.ts`; no backend or cluster capability. |

## Inventory difference at M2 completion

No M1 functionality was removed: all 97 original unit/component tests and 18 original browser tests still pass. M2 adds the capabilities above, with the stated main-thread limitation. Current exact totals and command output are recorded in `WORKLOG.md` and `docs/ACCEPTANCE.md`. No M3 feature is claimed in this historical M2 section.

## M3 capabilities and evidence

| Capability | Implementation and acceptance proof |
| --- | --- |
| Kind registry and expanded schemas | Separate API-group + kind modules cover section 8 resources with 27 lazy, pinned v1.34.12 schemas. CRDs, Gateway resources, Knative, and custom resources explicitly return `schema unavailable`. Registry/schema contracts retain all earlier tests. |
| Complete resource/reference semantics | Actual-field explicit, selector, inferred, and unresolved references include grants, RBAC, storage, scaling, NetworkPolicy, and scheduling. StatefulSet ordinals/claims, ReplicaSet/Job expansion, and eligible-node DaemonSet scheduling preserve provenance; CronJobs and empty Node sets invent no Pods. Missing targets say exactly `not found in this project`. |
| Seven views of one graph | `src/components/graphViews.ts` filters the same node/edge IDs for Application, Network, Workload, Cluster, Storage, Security, and Namespace modes. Manual positions persist across modes and reload; query filtering, relationship highlighting, and viewport-portal namespace/Node boundaries work in dark/light E2E. |
| Applicable inspector tabs | Registry summaries/explanations, redacted annotations/configuration, source relationships, and synthetic-resource behavior determine visible tabs. Roving Arrow/Home/End navigation and axe pass every applicable tab at 375/768/1280 in both themes. |
| Safe exports | Standalone SVG, decoded nonblank PNG, single-page PDF, allowlisted inventory/relationship JSON, exact source YAML, and full project JSON are downloaded as real browser files. Reports/diagrams exclude Secret configuration; source/project confirmation is per action and scans every variant's current/saved source. Independent export review ended with no critical/high findings. |
| Production rendering target | Secret-hint prefiltering avoids unnecessary main-thread YAML parsing; full layouts over 200 nodes commit in frame-aligned 100-node chunks without changing final IDs/edges/positions. The unchanged 500-node production assertion passes with analysis max 63.1 ms, worker max 92.1 ms, and 0 tasks over 100 ms (maximum 81 ms). See `docs/M3_PERFORMANCE.md`. |

## Inventory difference at M3 completion

No `docs/FUNCTIONALITY.md` entry or earlier test was removed. The legacy `design` view mode migrates to `application`; inspector keyboard tests now include the applicable Configuration tab; migration tests explicitly prove the old value remains in the readable backup. These are intentional M3 behavior changes, not lost functionality. Exact final totals and command output are in `WORKLOG.md` and `docs/ACCEPTANCE.md`.

## M4 capabilities and evidence

| Capability | Implementation and acceptance proof |
| --- | --- |
| Complete interactive curriculum | All 27 prompt.md section 13 modules (8 beginner, 10 intermediate, 9 advanced) have real manifests and all eight parts: concept, editable YAML, live graph, resources, flow, experiment, knowledge check, and practical challenge. Data-driven tests validate every experiment/challenge through the real analyzer. No whole module or required part is deferred to M5/M6. |
| First three lessons and scenario G | Deployments/replicas, Services/selectors, and ConfigMaps/Secrets run end to end in dedicated lesson variants with saved 8/8 progress, restored Architecture source, and reload/resume. Six themed Playwright tests use real Monaco Find/Replace and native edit contexts. Scenario G shows removed selector edges as a `Disconnected relationships (Simulated overlay)` and restores them on repair. |
| Every analytical simulation | Pure core functions cover scaling, Pod failure, scheduling, networking, storage, and configuration errors (selectors, missing ConfigMaps/Secrets/keys, wrong namespaces, ports/targetPorts, PVC/PV/StorageClass/volumes, resource requests, and image-pull uncertainty). Results always say Simulated, provide ordered evidence, and mark live outcomes unknown. PodGroups flatten correctly; standalone/observed targets cannot invent replacements. |
| Real configuration change summaries | Analysis commits compare actual previous/next nodes, relationships, replicas, expected containers, validation, and recursive field paths. Scalar values are omitted, including both old and new Secret values. Editor and lesson experiments share the same What changed region and full diff. |
| Secret-safe progress and learning export | LocalStorage records are sanitized against the catalog and contain only lesson/part/answer IDs, completion, and timestamps. Per-lesson/global reset and reload/resume work. `kubecanvas-learning-v1` JSON excludes source, simulation, and Secret values. Diagram/relationship exporters reject simulated graphs. |
| Accessible Learning and Simulation Labs | Shared navigation uses the real store, variants, Monaco, GraphCanvas, and Inspector. Every scenario passes both-theme axe; responsive lab/curriculum/multi-cluster checks pass at 375/768/1280 in both themes. Invalid/stale input is blocked rather than simulated or used to complete challenges. |
| M3 carry-over and M4 independent reviews | M3 tasks 3/4 received independent review; two high layout defects and all reported medium issues were fixed with regressions in `1fbd6d0`. M4 simulation/progress/export review ended with no critical/high/medium findings remaining; grouped Pods, standalone/observed failure, stale analysis, storage-intent, and selector-threshold findings were fixed in `125382c` and `88422c4`. |
| Production performance | `docs/M4_PERFORMANCE.md` records the unchanged 500-node production assertion: direct analysis max 75.5 ms, worker max 100.1 ms, 0 tasks over 100 ms (maximum 92 ms), and 243,828 initial gzip bytes. |

## Inventory difference at M4 completion

No `docs/FUNCTIONALITY.md` entry was removed. M4 adds the capabilities above and corrects related engine behavior: HTTPRoute rules backendRefs resolve, DaemonSet eligibility uses the Pod template, dense labels keep separation, compact primary buttons retain contrast, and storage summaries describe declared intent rather than actual binding. Standalone Pod replacement is now explicitly unknown instead of fabricated. Exact final counts and command output are recorded in `WORKLOG.md` and `docs/ACCEPTANCE.md`.
