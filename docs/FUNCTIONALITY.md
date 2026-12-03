# Functionality inventory

This inventory is recorded before M2. It proves the M1 feature set that must not regress. M2 is planned, not implemented.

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
| Unsaved-change warning | `src/App.tsx` dirty-only `beforeunload` listener | `src/App.m1.test.tsx` M1.18 |
| Automated unit/component validation | `src/core`, `src/store`, `src/components`, `src/styles`, `src/docs` tests | `npm test`: 13 files, 97 tests passed |
| Browser and accessibility validation | `e2e/workflows.spec.ts`, `responsive.spec.ts`, `graph-advanced.spec.ts` | `npm run test:e2e`: 18 tests passed |
| Phase 1 marked partial | `docs/ROADMAP.md` | `src/docs/roadmap.test.ts` |

## Planned M2 capabilities (not implemented)

| Capability | Planned implementation and acceptance proof |
| --- | --- |
| Versioned local projects | IndexedDB repository with create, rename, import, reopen, delete, autosave, variants, saved layouts, and view mode. Migration and reload E2E must prove no data loss. |
| Secret persistence consent | Default blocks persistence of Secret-containing files and explains the consequence. Explicit opt-in is required before raw Secret source is stored; no encryption claim. |
| Multiple files and tabs | One versioned file model with editor tabs, dirty tracking, and cross-file selector/reference resolution. |
| Folder and ZIP import | Safe extraction with traversal, entry count, total/individual size, and compression-ratio limits plus preserved originals. |
| Offline schema editing | Bundled versioned Kubernetes schemas, validation, autocomplete, and formatting with no network calls. |
| Core module split | Parser, model, relationships, graph, and redaction modules behind the existing public API, proven by the existing suite. |
| Cancellable incremental workers | Parsing and ELK move into Web Workers with obsolete-job cancellation and position/viewport preservation. |
| Monaco/bundle optimization | Lazy-load only required YAML editor assets; initial non-Monaco JavaScript is measured under 350 KB gzip. |
| Performance proof | Before/after metrics at 500 rendered nodes: analysis under 200 ms and no main-thread task over 100 ms. |
| Backend boundary contract | Documentation-only loopback/origin/session-token/argument/timeout/isolation contract for the helper that will be built in M5. |

## Inventory difference at M2 planning time

No loss has occurred: all M1 features above remain implemented and all 97 unit/component tests plus 18 browser tests pass. No M2 feature is marked implemented yet.
