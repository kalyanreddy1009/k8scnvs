# Functionality inventory

This inventory was recorded before M2 and is rechecked at M2 completion. It proves the M1 feature set has not regressed and records each M2 addition with evidence. The development main-thread long-task target remains a documented miss.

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
| Monaco/bundle optimization | Lazy SourceEditor, YAML contribution, and required controllers only. `npm run test:bundle`: 212,709 gzip bytes, no non-YAML assets; blocked-chunk E2E proves graph-first initialization. |
| Performance proof | Final worker analysis median/max 68.4/90.1 ms, passing <200 ms. **Main-thread target missed:** 6 tasks over 100 ms, longest 582 ms, in development React rendering. Exact evidence is in `docs/M2_PERFORMANCE.md`; no target/test was changed. |
| Backend boundary contract | Documentation-only Host/Origin/session/argument/timeout/cancellation/isolation contract and threat model. `src/docs/backend-contract.test.ts`; no backend or cluster capability. |

## Inventory difference at M2 completion

No M1 functionality was removed: all 97 original unit/component tests and 18 original browser tests still pass. M2 adds the capabilities above, with the stated main-thread limitation. Current exact totals and command output are recorded in `WORKLOG.md` and `docs/ACCEPTANCE.md`. No M3 feature is claimed.
